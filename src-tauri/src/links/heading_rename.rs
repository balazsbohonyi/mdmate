//! Heading rename refactoring: counts and rewrites `#slug` links pointing at a renamed heading
//! across the active document and open workspace roots.
//!
//! Closed files on disk are rewritten through the atomic writer preserving their original encoding
//! and line endings; open documents (dirty or clean) receive exact UTF-16 edits to apply in one
//! single undoable CodeMirror transaction.

use super::flow::{Buffer, Problem};
use super::rewrite::{Wanted, place_key};
use super::scan::{self, AnchorLink, Edit};
use super::walk::{Scope, read_unless_binary, walk_indexed};
use crate::access::display_path;
use crate::documents::AppState;
use crate::error::{AppError, friendly_io};
use crate::fs::atomic;
use crate::fs::encoding::{self, Decoded};
use crate::outline::slug::{HeadingAnchor, heading_anchors};
use crate::workspace::index::WorkspaceIndex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Preview returned before applying a heading rename.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HeadingRenamePlan {
    pub(crate) old_slug: String,
    pub(crate) same_file_links: usize,
    pub(crate) other_file_links: usize,
    pub(crate) other_files: usize,
}

/// One UTF-16 text replacement for an open editor buffer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Utf16Edit {
    pub(crate) from: usize,
    pub(crate) to: usize,
    pub(crate) insert: String,
}

/// Edits to apply to one open document in a single undoable CodeMirror transaction.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenHeadingEdit {
    pub(crate) id: u32,
    pub(crate) edits: Vec<Utf16Edit>,
}

/// Outcome of applying a heading rename across the workspace.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HeadingRenameReport {
    pub(crate) open_edits: Vec<OpenHeadingEdit>,
    pub(crate) files_written: usize,
    pub(crate) links_updated: usize,
    pub(crate) failed: Vec<Problem>,
}

/// Converts byte offsets in `text` to UTF-16 code unit offsets.
fn byte_to_utf16(text: &str, byte_offset: usize) -> usize {
    text[..byte_offset].encode_utf16().count()
}

/// Computes the exact `old_slug -> new_slug` rename map between `before` and `after` headings.
/// Handles duplicate-heading disambiguation shifts (`setup-1 -> setup`) automatically when heading
/// counts match.
pub(crate) fn slug_rename_map(
    before: &[HeadingAnchor],
    after: &[HeadingAnchor],
    line: usize,
) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if before.len() == after.len() {
        for (old, new) in before.iter().zip(after.iter()) {
            if old.slug != new.slug && !old.slug.is_empty() && !new.slug.is_empty() {
                map.insert(old.slug.clone(), new.slug.clone());
            }
        }
        return map;
    }
    if let (Some(old), Some(new)) = (
        before.iter().find(|h| h.line == line),
        after.iter().find(|h| h.line == line),
    ) && old.slug != new.slug
        && !old.slug.is_empty()
        && !new.slug.is_empty()
    {
        map.insert(old.slug.clone(), new.slug.clone());
    }
    map
}

/// Looks up the replacement fragment for `raw_fragment` / `decoded_fragment` in `slug_map`,
/// preserving a `user-content-` prefix if written.
fn mapped_fragment(decoded_fragment: &str, slug_map: &HashMap<String, String>) -> Option<String> {
    let (prefix, bare) = match decoded_fragment.strip_prefix("user-content-") {
        Some(rest) => ("user-content-", rest),
        None => ("", decoded_fragment),
    };
    let replacement = slug_map
        .get(bare)
        .or_else(|| slug_map.get(&bare.to_lowercase()))?;
    Some(format!("{prefix}{replacement}"))
}

/// Matches a fragment against a single `old_slug` (case-insensitive / `user-content-` aware).
fn matches_slug(decoded_fragment: &str, old_slug: &str) -> bool {
    let bare = decoded_fragment
        .strip_prefix("user-content-")
        .unwrap_or(decoded_fragment);
    bare == old_slug || bare.to_lowercase() == old_slug
}

/// Collects byte edits for every anchor link in `links` targeting `target` (or same-file when
/// `is_same_file` is true) whose fragment maps in `slug_map`.
fn edits_for_anchors(
    links: &[AnchorLink],
    file: Option<&Path>,
    target: Option<&Wanted>,
    is_same_file: bool,
    slug_map: &HashMap<String, String>,
    ignore_case: bool,
) -> Vec<Edit> {
    let mut edits = Vec::new();
    for link in links {
        let points_here = if link.path.is_empty() {
            is_same_file
        } else if let (Some(f), Some(wanted)) = (file, target) {
            wanted.resolves_to(f, &link.path, ignore_case)
        } else {
            false
        };
        if !points_here {
            continue;
        }
        if let Some(next_frag) = mapped_fragment(&link.fragment, slug_map) {
            edits.push(Edit {
                span: link.fragment_span.clone(),
                text: next_frag,
            });
        }
    }
    edits
}

/// Plans a heading rename: counts matching `#slug` links in the active document and across open
/// workspace roots (respecting unsaved open buffers).
pub(crate) fn plan_for(
    state: &AppState,
    id: u32,
    line: usize,
    buffers: &[Buffer],
) -> Result<HeadingRenamePlan, AppError> {
    let ignore_case = state.access().ignore_case();
    let doc_path: Option<PathBuf> = state
        .documents()
        .get(id)
        .filter(|e| !e.path.as_os_str().is_empty())
        .map(|e| e.path.clone());

    let active_text = active_document_text(id, doc_path.as_deref(), buffers)?;
    let anchors = heading_anchors(&active_text);
    let old_slug = anchors
        .iter()
        .find(|h| h.line == line)
        .map(|h| h.slug.clone())
        .unwrap_or_default();
    if old_slug.is_empty() {
        return Ok(HeadingRenamePlan {
            old_slug,
            same_file_links: 0,
            other_file_links: 0,
            other_files: 0,
        });
    }

    let wanted = doc_path.as_deref().and_then(Wanted::of);
    let same_file_links = scan::scan_anchors(&active_text)
        .iter()
        .filter(|link| {
            let points_here = if link.path.is_empty() {
                true
            } else if let (Some(p), Some(w)) = (doc_path.as_deref(), wanted.as_ref()) {
                w.resolves_to(p, &link.path, ignore_case)
            } else {
                false
            };
            points_here && matches_slug(&link.fragment, &old_slug)
        })
        .count();

    let Some(target_path) = doc_path else {
        return Ok(HeadingRenamePlan {
            old_slug,
            same_file_links,
            other_file_links: 0,
            other_files: 0,
        });
    };
    let Some(wanted) = wanted else {
        return Ok(HeadingRenamePlan {
            old_slug,
            same_file_links,
            other_file_links: 0,
            other_files: 0,
        });
    };

    let roots = workspace_roots_for(state, &target_path);
    let open_map = open_buffer_map(state, buffers, ignore_case);
    let target_key = place_key(&target_path, ignore_case);

    let mut seen: HashSet<String> = HashSet::new();
    if let Some(k) = &target_key {
        seen.insert(k.clone());
    }
    let mut other_file_links = 0usize;
    let mut other_files = 0usize;

    // Open buffers first (covers dirty tabs and open files).
    for (key, (buf_id, path, text)) in &open_map {
        if *buf_id == id || !seen.insert(key.clone()) {
            continue;
        }
        let count = scan::scan_anchors(text)
            .iter()
            .filter(|link| {
                !link.path.is_empty()
                    && wanted.resolves_to(path, &link.path, ignore_case)
                    && matches_slug(&link.fragment, &old_slug)
            })
            .count();
        if count > 0 {
            other_file_links += count;
            other_files += 1;
        }
    }

    let index = state.index();
    walk_workspace_files(&roots, index, ignore_case, &mut seen, |path, bytes| {
        if let Decoded::Text { text, .. } = encoding::decode(bytes) {
            let count = scan::scan_anchors(&text)
                .iter()
                .filter(|link| {
                    !link.path.is_empty()
                        && wanted.resolves_to(path, &link.path, ignore_case)
                        && matches_slug(&link.fragment, &old_slug)
                })
                .count();
            if count > 0 {
                other_file_links += count;
                other_files += 1;
            }
        }
    });

    Ok(HeadingRenamePlan {
        old_slug,
        same_file_links,
        other_file_links,
        other_files,
    })
}

/// Applies a heading rename across open buffers (returning exact UTF-16 edits for one undoable
/// transaction per tab) and closed workspace files on disk (atomically preserving encoding & EOL).
pub(crate) fn apply_for(
    state: &AppState,
    id: u32,
    line: usize,
    after_active_text: &str,
    buffers: &[Buffer],
) -> Result<HeadingRenameReport, AppError> {
    let ignore_case = state.access().ignore_case();
    let doc_path: Option<PathBuf> = state
        .documents()
        .get(id)
        .filter(|e| !e.path.as_os_str().is_empty())
        .map(|e| e.path.clone());

    let before_active_text = active_document_text(id, doc_path.as_deref(), buffers)?;
    let before_anchors = heading_anchors(&before_active_text);
    let after_anchors = heading_anchors(after_active_text);
    let slug_map = slug_rename_map(&before_anchors, &after_anchors, line);

    let mut report = HeadingRenameReport::default();
    if slug_map.is_empty() {
        return Ok(report);
    }

    let wanted = doc_path.as_deref().and_then(Wanted::of);

    // 1. Same-file anchor edits (computed against `after_active_text`? No: computed against
    // `before_active_text` so the editor can combine heading edit + anchor edits in ONE transaction!).
    let same_anchors = scan::scan_anchors(&before_active_text);
    let same_edits = edits_for_anchors(
        &same_anchors,
        doc_path.as_deref(),
        wanted.as_ref(),
        true,
        &slug_map,
        ignore_case,
    );
    if !same_edits.is_empty() {
        let utf16: Vec<Utf16Edit> = same_edits
            .iter()
            .map(|e| Utf16Edit {
                from: byte_to_utf16(&before_active_text, e.span.start),
                to: byte_to_utf16(&before_active_text, e.span.end),
                insert: e.text.clone(),
            })
            .collect();
        report.links_updated += utf16.len();
        report.open_edits.push(OpenHeadingEdit { id, edits: utf16 });
    }

    let Some(target_path) = doc_path else {
        return Ok(report);
    };
    let Some(wanted) = wanted else {
        return Ok(report);
    };

    let roots = workspace_roots_for(state, &target_path);
    let open_map = open_buffer_map(state, buffers, ignore_case);
    let mut seen: HashSet<String> = HashSet::new();
    if let Some(k) = place_key(&target_path, ignore_case) {
        seen.insert(k);
    }

    // 2. Other open documents: return UTF-16 edits so their editors apply in one undoable step.
    for (key, (buf_id, path, text)) in &open_map {
        if *buf_id == id || !seen.insert(key.clone()) {
            continue;
        }
        let anchors = scan::scan_anchors(text);
        let edits = edits_for_anchors(
            &anchors,
            Some(path.as_path()),
            Some(&wanted),
            false,
            &slug_map,
            ignore_case,
        );
        if !edits.is_empty() {
            let utf16: Vec<Utf16Edit> = edits
                .iter()
                .map(|e| Utf16Edit {
                    from: byte_to_utf16(text, e.span.start),
                    to: byte_to_utf16(text, e.span.end),
                    insert: e.text.clone(),
                })
                .collect();
            report.links_updated += utf16.len();
            report.open_edits.push(OpenHeadingEdit {
                id: *buf_id,
                edits: utf16,
            });
        }
    }

    // 3. Closed workspace Markdown files on disk: rewrite atomically preserving encoding & EOL.
    let index = state.index();
    let mut to_write: Vec<(PathBuf, Vec<u8>, usize)> = Vec::new();
    walk_workspace_files(&roots, index, ignore_case, &mut seen, |path, bytes| {
        let Decoded::Text { format, text } = encoding::decode(bytes) else {
            return;
        };
        let anchors = scan::scan_anchors(&text);
        let edits = edits_for_anchors(
            &anchors,
            Some(path),
            Some(&wanted),
            false,
            &slug_map,
            ignore_case,
        );
        if edits.is_empty() {
            return;
        }
        let out = encoding::encode(&scan::apply(&text, &edits), format);
        if out != bytes {
            to_write.push((path.to_path_buf(), out, edits.len()));
        }
    });

    for (path, out, count) in to_write {
        match std::fs::metadata(&path) {
            Ok(meta) if meta.permissions().readonly() => {
                report.failed.push(Problem {
                    path: display_path(&path),
                    reason: "the file is read-only".into(),
                });
            }
            Err(error) => {
                report.failed.push(Problem {
                    path: display_path(&path),
                    reason: friendly_io(&error),
                });
            }
            Ok(_) => match atomic::write_atomic_with(&path, &out, |_| Ok(())) {
                Ok(()) => {
                    report.files_written += 1;
                    report.links_updated += count;
                }
                Err(error) => {
                    report.failed.push(Problem {
                        path: display_path(&path),
                        reason: error.to_string(),
                    });
                }
            },
        }
    }

    Ok(report)
}

fn active_document_text(
    id: u32,
    doc_path: Option<&Path>,
    buffers: &[Buffer],
) -> Result<String, AppError> {
    if let Some(buf) = buffers.iter().find(|b| b.id == id) {
        return Ok(buf.text.clone());
    }
    let Some(path) = doc_path else {
        return Err(AppError::Invalid("document text not supplied".into()));
    };
    let bytes = std::fs::read(path)?;
    match encoding::decode(&bytes) {
        Decoded::Text { text, .. } => Ok(text),
        Decoded::Unsupported { display } => Ok(display),
    }
}

fn workspace_roots_for(state: &AppState, target_path: &Path) -> Vec<PathBuf> {
    let access = state.access();
    if let Ok(resolved) = access.resolve(target_path) {
        let held = access.roots_containing(&resolved);
        if !held.is_empty() {
            return held;
        }
    }
    access
        .roots()
        .iter()
        .map(|root| root.path.clone())
        .collect()
}

fn open_buffer_map(
    state: &AppState,
    buffers: &[Buffer],
    ignore_case: bool,
) -> HashMap<String, (u32, PathBuf, String)> {
    let mut map = HashMap::new();
    for buf in buffers {
        if let Some(entry) = state.documents().get(buf.id)
            && !entry.path.as_os_str().is_empty()
            && let Some(key) = place_key(&entry.path, ignore_case)
        {
            map.insert(key, (buf.id, entry.path.clone(), buf.text.clone()));
        }
    }
    map
}

fn walk_workspace_files(
    roots: &[PathBuf],
    index: &WorkspaceIndex,
    ignore_case: bool,
    seen: &mut HashSet<String>,
    mut visit: impl FnMut(&Path, &[u8]),
) {
    for root in roots {
        walk_indexed(
            Some(index),
            root,
            Scope::Markdown,
            || false,
            |_| false,
            |path| {
                let Some(key) = place_key(path, ignore_case) else {
                    return true;
                };
                if !seen.insert(key) {
                    return true;
                }
                if let Ok(Some(bytes)) = read_unless_binary(path) {
                    visit(path, &bytes);
                }
                true
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::encoding::{Encoding, Format};

    #[test]
    fn heading_rename_scan_anchors_captures_inline_ref_html_and_skips_code_and_images() {
        let doc = [
            "Inline [a](#old-title) and [b](guide.md#old-title) and [c](sub/a.md#user-content-old-title).",
            "Image ![pic](img.png#frag) and <img src=\"img.png#frag\">.",
            "HTML <a href=\"guide.md#old-title\">link</a> and <a href='#old-title'>same</a>.",
            "Inline code `[skip](#old-title)` stays untouched.",
            "```md",
            "[fenced](#old-title)",
            "```",
            "[ref]: guide.md#old-title \"Title\"",
        ]
        .join("\n");

        let found = scan::scan_anchors(&doc);
        let summary: Vec<(&str, &str)> = found
            .iter()
            .map(|a| (a.path.as_str(), a.fragment.as_str()))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("", "old-title"),
                ("guide.md", "old-title"),
                ("sub/a.md", "user-content-old-title"),
                ("guide.md", "old-title"),
                ("", "old-title"),
                ("guide.md", "old-title"),
            ]
        );
        for item in &found {
            assert_eq!(&doc[item.fragment_span.clone()], item.raw_fragment);
        }
    }

    #[test]
    fn heading_rename_plan_and_apply_updates_workspace_buffers_duplicates_and_preserves_encoding() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = std::fs::canonicalize(dir.path()).expect("canon");
        let guide = root.join("guide.md");
        let api = root.join("api.md");
        let utf16_file = root.join("utf16.md");

        let guide_before = [
            "# Guide",
            "",
            "## Setup",
            "",
            "See [first](#setup) and [second](#setup-1) and `[code](#setup)`.",
            "",
            "## Setup",
            "",
            "Duplicate heading body.",
        ]
        .join("\n");
        let guide_after = guide_before.replacen("## Setup", "## Installation", 1);

        // Closed CRLF file referencing both #setup and #setup-1 and a fenced code block.
        let api_content = "# API\r\n\r\nSee [one](guide.md#setup) and [two](guide.md#setup-1).\r\n```\r\n[skip](guide.md#setup)\r\n```\r\n";
        std::fs::write(&guide, guide_before.as_bytes()).expect("write guide");
        std::fs::write(&api, api_content.as_bytes()).expect("write api");

        // Closed UTF-16 LE BOM file referencing guide.md#user-content-setup.
        let utf16_text = "# Notes\r\n\r\n[ref]: guide.md#user-content-setup\r\n";
        let utf16_bytes = encoding::encode(
            utf16_text,
            Format {
                encoding: Encoding::Utf16Le,
                bom: true,
            },
        );
        std::fs::write(&utf16_file, &utf16_bytes).expect("write utf16");

        let ignore_case = crate::platform::Platform::paths_ignore_case(&crate::platform::current());
        let state = AppState::new(ignore_case);
        state.access().grant_root(&root).expect("grant root");
        let resolved = state.access().grant_file(&guide).expect("grant guide");
        let doc_id = state.documents().register(&resolved, None, 0);
        let buffers = vec![Buffer {
            id: doc_id,
            text: guide_before.clone(),
        }];

        let plan = plan_for(&state, doc_id, 3, &buffers).expect("plan");
        assert_eq!(plan.old_slug, "setup");
        assert_eq!(plan.same_file_links, 1);
        assert_eq!(plan.other_file_links, 2);
        assert_eq!(plan.other_files, 2);

        let report = apply_for(&state, doc_id, 3, &guide_after, &buffers).expect("apply");
        assert!(report.failed.is_empty());
        assert_eq!(report.files_written, 2);
        // 2 same-file links (#setup -> #installation, #setup-1 -> #setup) + 2 in api.md + 1 in utf16.md
        assert_eq!(report.links_updated, 5);
        assert_eq!(report.open_edits.len(), 1);
        assert_eq!(report.open_edits[0].id, doc_id);
        assert_eq!(report.open_edits[0].edits.len(), 2);

        // Verify CRLF preserved in api.md and code block untouched.
        let api_after = std::fs::read_to_string(&api).expect("read api");
        assert_eq!(
            api_after,
            "# API\r\n\r\nSee [one](guide.md#installation) and [two](guide.md#setup).\r\n```\r\n[skip](guide.md#setup)\r\n```\r\n"
        );

        // Verify UTF-16 LE BOM + user-content- prefix preserved in utf16.md.
        let utf16_after_bytes = std::fs::read(&utf16_file).expect("read utf16");
        assert!(utf16_after_bytes.starts_with(&[0xFF, 0xFE]));
        let Decoded::Text { format, text } = encoding::decode(&utf16_after_bytes) else {
            panic!("expected UTF-16 LE text");
        };
        assert_eq!(format.encoding, Encoding::Utf16Le);
        assert!(format.bom);
        assert_eq!(
            text,
            "# Notes\r\n\r\n[ref]: guide.md#user-content-installation\r\n"
        );
    }
}
