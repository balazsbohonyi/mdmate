//! GitHub-compatible heading text extraction and `#slug` anchor generation.
//!
//! Mirrors `src/editor/headingSlug.ts` (`headingText`, `githubSlug`, `headingAnchors`) so Rust
//! workspace heading jump, broken-anchor checking, heading rename refactoring, and workspace link
//! health produce the exact same slugs as the editor.

use super::{Heading, scan};
use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

/// Characters removed by `github-slugger`: everything except Unicode letters, marks, digits,
/// connector punctuation (`_`), ASCII space, and ASCII hyphen.
static SLUG_STRIP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^\p{L}\p{M}\p{N}\p{Pc} -]").expect("a valid regex"));

/// GitHub's heading slug: lowercase, strip non-(letter|mark|number|connector|space|hyphen),
/// then replace each ASCII space with `-`.
pub(crate) fn github_slug(text: &str) -> String {
    let lower = text.to_lowercase();
    let stripped = SLUG_STRIP.replace_all(&lower, "");
    stripped.replace(' ', "-")
}

/// True for ASCII punctuation escapable with `\` in CommonMark.
fn is_ascii_punct(b: u8) -> bool {
    b.is_ascii_punctuation()
}

/// True when `c` is a Unicode word character (letter, number, or `_`) for intraword `_` checks.
fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Finds the matching `]` for `[` at `start` (respecting backslash escapes and inline code).
fn find_close_bracket(bytes: &[u8], start: usize) -> Option<usize> {
    let mut i = start + 1;
    let mut depth = 1usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if b == b'`' {
            let mut ticks = 0;
            while i + ticks < bytes.len() && bytes[i + ticks] == b'`' {
                ticks += 1;
            }
            if let Some(close) = find_closing_ticks(bytes, i + ticks, ticks) {
                i = close + ticks;
                continue;
            }
            i += ticks;
            continue;
        }
        if b == b'[' {
            depth += 1;
        } else if b == b']' {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

/// Finds a run of exactly `count` backticks starting at or after `from`.
fn find_closing_ticks(bytes: &[u8], from: usize, count: usize) -> Option<usize> {
    let mut i = from;
    while i < bytes.len() {
        if bytes[i] == b'`' {
            let start = i;
            while i < bytes.len() && bytes[i] == b'`' {
                i += 1;
            }
            if i - start == count {
                return Some(start);
            }
        } else {
            i += 1;
        }
    }
    None
}

/// Finds the closing `)` of an inline link destination starting at `(` at `open`.
fn find_inline_dest_end(bytes: &[u8], open: usize) -> Option<usize> {
    let mut i = open + 1;
    let mut parens = 1usize;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        match b {
            b'"' | b'\'' => quote = Some(b),
            b'(' => parens += 1,
            b')' => {
                parens -= 1;
                if parens == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// Checks if `<...>` starting at `start` is an autolink (`<scheme:...>` or `<a@b.c>`) vs HTML tag.
/// Returns `Some((end_exclusive, is_autolink))`.
fn scan_angle(text: &str, start: usize) -> Option<(usize, bool)> {
    let rest = text.get(start + 1..)?;
    let close_rel = rest.find('>')?;
    let inner = &rest[..close_rel];
    if inner.is_empty() || inner.contains('<') || inner.contains('\n') {
        return None;
    }
    // Autolink: URI `<scheme:rest>` or email `<user@host>` (no spaces).
    let no_space = !inner.chars().any(char::is_whitespace);
    if no_space {
        if let Some(colon) = inner.find(':') {
            let scheme = &inner[..colon];
            if scheme.len() >= 2
                && scheme.as_bytes()[0].is_ascii_alphabetic()
                && scheme
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
            {
                return Some((start + 1 + close_rel + 1, true));
            }
        }
        if inner.contains('@') && !inner.starts_with('/') && !inner.starts_with('!') {
            return Some((start + 1 + close_rel + 1, true));
        }
    }
    // HTML tag: starts with ASCII letter, `/letter`, `!--`, `?`, or `!letter`.
    let bytes = inner.as_bytes();
    let is_html = bytes[0].is_ascii_alphabetic()
        || (bytes[0] == b'/' && bytes.get(1).is_some_and(u8::is_ascii_alphabetic))
        || inner.starts_with("!--")
        || bytes[0] == b'?'
        || (bytes[0] == b'!' && bytes.get(1).is_some_and(u8::is_ascii_alphabetic));
    if is_html {
        return Some((start + 1 + close_rel + 1, false));
    }
    None
}

/// Strips Markdown inline syntax from heading text, matching `headingText` in `headingSlug.ts`.
pub(crate) fn heading_text(source: &str) -> String {
    strip_inline(source).trim().to_owned()
}

fn strip_inline(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = String::with_capacity(source.len());
    let mut i = 0;

    while i < bytes.len() {
        let b = bytes[i];

        // Backslash escape: `\*` -> `*`
        if b == b'\\' && i + 1 < bytes.len() && is_ascii_punct(bytes[i + 1]) {
            out.push(bytes[i + 1] as char);
            i += 2;
            continue;
        }

        // Inline code span: strip backticks, keep code body verbatim.
        if b == b'`' {
            let mut ticks = 0;
            while i + ticks < bytes.len() && bytes[i + ticks] == b'`' {
                ticks += 1;
            }
            if let Some(close) = find_closing_ticks(bytes, i + ticks, ticks) {
                let inner = &source[i + ticks..close];
                // CommonMark strips one leading and trailing space if non-all-space and both exist.
                let trimmed = if inner.len() >= 2
                    && inner.starts_with(' ')
                    && inner.ends_with(' ')
                    && inner.bytes().any(|c| c != b' ')
                {
                    &inner[1..inner.len() - 1]
                } else {
                    inner
                };
                out.push_str(trimmed);
                i = close + ticks;
                continue;
            }
            for _ in 0..ticks {
                out.push('`');
            }
            i += ticks;
            continue;
        }

        // Image `![alt](url)` or `![alt][ref]` -> dropped completely (matches Lezer Image node).
        if b == b'!'
            && bytes.get(i + 1) == Some(&b'[')
            && let Some(close_br) = find_close_bracket(bytes, i + 1)
        {
            if bytes.get(close_br + 1) == Some(&b'(')
                && let Some(close_par) = find_inline_dest_end(bytes, close_br + 1)
            {
                i = close_par + 1;
                continue;
            }
            if bytes.get(close_br + 1) == Some(&b'[')
                && let Some(close_ref) = find_close_bracket(bytes, close_br + 1)
            {
                i = close_ref + 1;
                continue;
            }
        }

        // Link `[text](url)` or `[text][ref]` -> keep rendered `text`, drop link syntax.
        if b == b'['
            && let Some(close_br) = find_close_bracket(bytes, i)
        {
            if bytes.get(close_br + 1) == Some(&b'(')
                && let Some(close_par) = find_inline_dest_end(bytes, close_br + 1)
            {
                out.push_str(&strip_inline(&source[i + 1..close_br]));
                i = close_par + 1;
                continue;
            }
            if bytes.get(close_br + 1) == Some(&b'[')
                && let Some(close_ref) = find_close_bracket(bytes, close_br + 1)
            {
                out.push_str(&strip_inline(&source[i + 1..close_br]));
                i = close_ref + 1;
                continue;
            }
        }

        // HTML tag vs Autolink.
        if b == b'<'
            && let Some((end, is_autolink)) = scan_angle(source, i)
        {
            if is_autolink {
                // Autolink: drop `<` and `>`, keep the URL/email text.
                out.push_str(&source[i + 1..end - 1]);
            }
            i = end;
            continue;
        }

        // Strikethrough `~~...~~` or `~...~` (GFM)
        if b == b'~' {
            let mut count = 0;
            while i + count < bytes.len() && bytes[i + count] == b'~' {
                count += 1;
            }
            if (count == 1 || count == 2)
                && let Some(close) = find_delim_close(source, i + count, b'~', count, false)
            {
                out.push_str(&strip_inline(&source[i + count..close]));
                i = close + count;
                continue;
            }
        }

        // Emphasis / strong `*` or `_`
        if b == b'*' || b == b'_' {
            let mut count = 0;
            while i + count < bytes.len() && bytes[i + count] == b {
                count += 1;
            }
            let prev_word = source[..i].chars().next_back().is_some_and(is_word_char);
            let next_space = source[i + count..]
                .chars()
                .next()
                .is_none_or(char::is_whitespace);
            // Underscore cannot open intraword emphasis (`foo_bar_baz`).
            let can_open = !(next_space || b == b'_' && prev_word);
            if can_open {
                // Try matching largest valid run (2 then 1, or 3 -> 2 + 1).
                let try_len = count.min(2);
                if let Some(close) = find_delim_close(source, i + try_len, b, try_len, b == b'_') {
                    out.push_str(&strip_inline(&source[i + try_len..close]));
                    i = close + try_len;
                    continue;
                }
                if try_len == 2
                    && let Some(close) = find_delim_close(source, i + 1, b, 1, b == b'_')
                {
                    out.push_str(&strip_inline(&source[i + 1..close]));
                    i = close + 1;
                    continue;
                }
            }
        }

        // Ordinary UTF-8 char.
        let ch = source[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

/// Finds a matching closing delimiter run of `delim` of length `count` starting at or after `from`.
fn find_delim_close(
    source: &str,
    from: usize,
    delim: u8,
    count: usize,
    no_intraword: bool,
) -> Option<usize> {
    let bytes = source.as_bytes();
    let mut i = from;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if b == b'`' {
            let mut ticks = 0;
            while i + ticks < bytes.len() && bytes[i + ticks] == b'`' {
                ticks += 1;
            }
            if let Some(close) = find_closing_ticks(bytes, i + ticks, ticks) {
                i = close + ticks;
                continue;
            }
            i += ticks;
            continue;
        }
        if b == delim {
            let run_start = i;
            while i < bytes.len() && bytes[i] == delim {
                i += 1;
            }
            let run_len = i - run_start;
            if run_len >= count && run_start > from {
                let prev_space = source[..run_start]
                    .chars()
                    .next_back()
                    .is_none_or(char::is_whitespace);
                let next_word = source[run_start + count..]
                    .chars()
                    .next()
                    .is_some_and(is_word_char);
                if !(prev_space || no_intraword && next_word) {
                    return Some(run_start);
                }
            }
            continue;
        }
        i += 1;
    }
    None
}

/// One heading together with its rendered text and deduplicated GitHub slug.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct HeadingAnchor {
    pub(crate) level: u8,
    pub(crate) line: usize,
    pub(crate) raw: String,
    pub(crate) text: String,
    pub(crate) slug: String,
}

/// Computes rendered text and deduplicated GitHub slugs (`-1`, `-2`, ...) for `headings`.
pub(crate) fn anchors_of(headings: &[Heading]) -> Vec<HeadingAnchor> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    headings
        .iter()
        .map(|h| {
            let rendered = heading_text(&h.text);
            let base = github_slug(&rendered);
            let count = *seen.get(&base).unwrap_or(&0);
            seen.insert(base.clone(), count + 1);
            let slug = if count == 0 {
                base
            } else {
                format!("{base}-{count}")
            };
            HeadingAnchor {
                level: h.level,
                line: h.line,
                raw: h.text.clone(),
                text: rendered,
                slug,
            }
        })
        .collect()
}

/// Scans `text` and returns every top-level heading with its rendered text and GitHub slug.
pub(crate) fn heading_anchors(text: &str) -> Vec<HeadingAnchor> {
    let (headings, _) = scan(text);
    anchors_of(&headings)
}

/// True when `fragment` matches any heading anchor in `anchors` (exact, `user-content-` stripped,
/// or case-insensitive fallback, matching `findAnchor` in `headingSlug.ts`).
pub(crate) fn has_anchor(anchors: &[HeadingAnchor], fragment: &str) -> bool {
    let wanted = fragment.strip_prefix("user-content-").unwrap_or(fragment);
    let lower = wanted.to_lowercase();
    anchors.iter().any(|a| a.slug == wanted || a.slug == lower)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_matches_github_and_ts_parity_table() {
        let cases: &[(&str, &str, &str)] = &[
            ("Hello World", "Hello World", "hello-world"),
            (
                "**Bold** and *Italic*",
                "Bold and Italic",
                "bold-and-italic",
            ),
            ("Use `foo_bar` here", "Use foo_bar here", "use-foo_bar-here"),
            (
                "Read [the docs](https://example.com \"title\")",
                "Read the docs",
                "read-the-docs",
            ),
            ("See [Ref][id] now", "See Ref now", "see-ref-now"),
            ("With ![badge](img.png) icon", "With  icon", "with--icon"),
            (
                "HTML <span>Inner</span> & <kbd>Ctrl</kbd>",
                "HTML Inner & Ctrl",
                "html-inner--ctrl",
            ),
            (
                "Autolink <https://example.com>",
                "Autolink https://example.com",
                "autolink-httpsexamplecom",
            ),
            (
                "Escaped \\*star\\* and \\[br\\]",
                "Escaped *star* and [br]",
                "escaped-star-and-br",
            ),
            ("Strike ~~old~~ new", "Strike old new", "strike-old-new"),
            (
                "snake_case_name stays",
                "snake_case_name stays",
                "snake_case_name-stays",
            ),
            (
                "Café & Résumé — 2026!",
                "Café & Résumé — 2026!",
                "café--résumé--2026",
            ),
            ("日本語の見出し", "日本語の見出し", "日本語の見出し"),
            (
                "`a **b**` stays literal",
                "a **b** stays literal",
                "a-b-stays-literal",
            ),
        ];
        for &(raw, expected_text, expected_slug) in cases {
            let rendered = heading_text(raw);
            assert_eq!(rendered, expected_text, "heading_text({raw:?})");
            assert_eq!(
                github_slug(&rendered),
                expected_slug,
                "github_slug({raw:?})"
            );
        }
    }

    #[test]
    fn duplicate_headings_number_with_github_suffixes() {
        let doc = "# Intro\n## Setup\n## Setup\n### **Setup**\n";
        let anchors = heading_anchors(doc);
        let slugs: Vec<&str> = anchors.iter().map(|a| a.slug.as_str()).collect();
        assert_eq!(slugs, vec!["intro", "setup", "setup-1", "setup-2"]);
        assert!(has_anchor(&anchors, "setup-2"));
        assert!(has_anchor(&anchors, "user-content-setup-1"));
        assert!(has_anchor(&anchors, "INTRO"));
        assert!(!has_anchor(&anchors, "missing"));
    }
}
