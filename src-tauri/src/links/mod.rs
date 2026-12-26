//! Link guard, scan and rewrite.
//!
//! The page hands over a document id and the target as it is written in the text. Rust rebuilds
//! everything from those two: the folder comes from its own record of the document, and the guard
//! ([`guard`]) decides what the target may do. The page never names a path or a URL to open.

pub(crate) mod flow;
pub(crate) mod guard;
pub(crate) mod heading_rename;
pub(crate) mod licenses;
pub(crate) mod references;
pub(crate) mod rewrite;
pub(crate) mod scan;
pub(crate) mod walk;

use crate::access::{Access, display_path, is_inside};
use crate::error::{AppError, friendly_io};
use crate::fs::encoding::{self, Decoded};
use crate::fs::kind::is_known_binary;
use crate::outline::slug::{HeadingAnchor, has_anchor, heading_anchors};
use guard::{Approved, FileKind, FileSystem, Lexical, Step, Target};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Hands an approved target to the OS. The real one goes through the platform layer.
pub(crate) trait Opener {
    fn open(&self, target: &Approved) -> Result<(), AppError>;
}

/// The real opener: the platform layer's `open_external`.
#[derive(Debug)]
pub(crate) struct PlatformOpener;

impl Opener for PlatformOpener {
    fn open(&self, target: &Approved) -> Result<(), AppError> {
        use crate::platform::Platform as _;
        crate::platform::current()
            .open_external(target.as_str())
            .map_err(|error| AppError::Open(friendly_io(&error)))
    }
}

/// What a link leads to, for the page to style or describe it. Nothing is opened or granted.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum LinkInfo {
    Anchor {
        fragment: String,
    },
    Web {
        url: String,
    },
    Markdown {
        path: String,
        fragment: Option<String>,
    },
    Image {
        path: String,
    },
    /// Opens in its default app after the user says yes.
    File {
        path: String,
    },
    Missing {
        path: String,
    },
    Refused {
        reason: &'static str,
    },
}

/// What following a link did.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum Followed {
    /// A heading in the same document; the page moves the caret.
    Anchor { fragment: String },
    /// Handed to the browser, the mail app or a file's default app.
    Opened,
    /// A file Rust has now let the page open, by this path: a Markdown file, or a text file
    /// the link names a line of.
    Document {
        path: String,
        fragment: Option<String>,
        line: Option<u32>,
        column: Option<u32>,
    },
}

fn target_of(href: &str, folder: &Path, fs: &impl FileSystem) -> Result<Target, guard::Refusal> {
    guard::classify(href).and_then(|lexical| guard::resolve(lexical, folder, fs))
}

/// Describes where `href`, written in a document in `folder`, leads.
pub(crate) fn describe(href: &str, folder: &Path, fs: &impl FileSystem) -> LinkInfo {
    match target_of(href, folder, fs) {
        Err(refusal) => LinkInfo::Refused {
            reason: refusal.as_str(),
        },
        Ok(Target::Anchor(fragment)) => LinkInfo::Anchor { fragment },
        Ok(Target::Web(url)) => LinkInfo::Web {
            url: url.as_str().to_owned(),
        },
        Ok(Target::Missing(path)) => LinkInfo::Missing {
            path: display_path(&path),
        },
        Ok(Target::File {
            path,
            kind,
            fragment,
            ..
        }) => {
            let path = display_path(&path);
            match kind {
                FileKind::Markdown => LinkInfo::Markdown { path, fragment },
                FileKind::Image => LinkInfo::Image { path },
                FileKind::Other => LinkInfo::File { path },
            }
        }
    }
}

/// The most targets one [`missing`] call checks, so one request stays a short piece of work.
pub(crate) const CHECK_LIMIT: usize = 500;

/// What is wrong with a checked link target, if anything.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum LinkProblem {
    MissingFile,
    MissingHeading { fragment: String },
}

/// For each target, whether its file is missing or its `#anchor` heading does not exist in the
/// target Markdown file. Open unsaved `buffers` override disk content for heading checks.
/// Line-suffix fragments (`#L12`, `#L12-L20`) remain valid when the file exists.
pub(crate) fn check_detailed(
    hrefs: &[String],
    folder: &Path,
    open: &[(PathBuf, String)],
    ignore_case: bool,
    fs: &impl FileSystem,
) -> Vec<Option<LinkProblem>> {
    let mut dirty_map: HashMap<String, &str> = HashMap::new();
    for (path, text) in open {
        if let Some(key) = rewrite::place_key(path, ignore_case) {
            dirty_map.insert(key, text.as_str());
        }
    }
    let mut anchor_cache: HashMap<String, Option<Vec<HeadingAnchor>>> = HashMap::new();

    hrefs
        .iter()
        .map(|href| match target_of(href, folder, fs) {
            Ok(Target::Missing(_)) => Some(LinkProblem::MissingFile),
            Ok(Target::File {
                path,
                kind: FileKind::Markdown,
                fragment: Some(fragment),
                place,
            }) => {
                if fragment.is_empty() {
                    return None;
                }
                let key = rewrite::place_key(&path, ignore_case)
                    .unwrap_or_else(|| path.to_string_lossy().into_owned());
                let anchors = anchor_cache.entry(key.clone()).or_insert_with(|| {
                    if let Some(text) = dirty_map.get(&key) {
                        return Some(heading_anchors(text));
                    }
                    let bytes = std::fs::read(&path).ok()?;
                    match encoding::decode(&bytes) {
                        Decoded::Text { text, .. } => Some(heading_anchors(&text)),
                        Decoded::Unsupported { display } => Some(heading_anchors(&display)),
                    }
                });
                let anchors = anchors.as_deref()?;
                if has_anchor(anchors, &fragment) || place.is_some() {
                    None
                } else {
                    Some(LinkProblem::MissingHeading { fragment })
                }
            }
            _ => None,
        })
        .collect()
}

/// Resolves a missing relative Markdown link target when it is safe to create inside an open
/// workspace root. Returns `Err(LinkRefused)` for refused syntax, `Err(NotAllowed)` for
/// non-Markdown or outside-root targets, or `Ok(resolved_path)` inside an open workspace root.
fn resolve_creatable_md(href: &str, folder: &Path, access: &Access) -> Result<PathBuf, AppError> {
    let lexical = guard::classify(href).map_err(|r| AppError::LinkRefused(r.as_str()))?;
    let Lexical::Relative { steps, .. } = lexical else {
        return Err(AppError::NotAllowed("not a relative file link".into()));
    };
    if guard::is_network(folder) {
        return Err(AppError::LinkRefused("network"));
    }
    let mut path = folder.to_path_buf();
    for step in steps {
        match step {
            Step::Up => {
                if !path.pop() {
                    return Err(AppError::NotAllowed("path escapes root".into()));
                }
            }
            Step::Name(name) => path.push(name),
        }
    }
    if guard::kind_of(&path) != Some(FileKind::Markdown) {
        return Err(AppError::NotAllowed("not a Markdown file".into()));
    }
    // Walk up until an existing ancestor, canonicalize it, and verify the resolved target
    // stays strictly inside an open workspace root (blocking symlink/junction escapes).
    let mut existing = path.as_path();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name() else {
            return Err(AppError::NotAllowed("no existing parent".into()));
        };
        tail.push(name.to_os_string());
        existing = existing
            .parent()
            .ok_or_else(|| AppError::NotAllowed("no existing parent".into()))?;
    }
    if !existing.is_dir() {
        return Err(AppError::NotAllowed("parent is not a folder".into()));
    }
    let canonical_parent = std::fs::canonicalize(existing)?;
    if guard::is_network(&canonical_parent) {
        return Err(AppError::LinkRefused("network"));
    }
    let mut resolved = canonical_parent;
    for part in tail.into_iter().rev() {
        resolved.push(part);
    }
    if resolved.exists() {
        return Err(AppError::Invalid("target already exists".into()));
    }
    let text = resolved.to_string_lossy();
    let key = if access.ignore_case() {
        text.to_lowercase()
    } else {
        text.into_owned()
    };
    let in_root = access.roots().iter().any(|root| is_inside(&key, &root.key));
    if !in_root {
        return Err(AppError::NotAllowed(
            "outside open workspace folders".into(),
        ));
    }
    Ok(resolved)
}

/// Returns the display path if `href` is a missing relative `.md` link that may be created inside
/// an open workspace root, or `None` otherwise.
pub(crate) fn can_create_missing_md(href: &str, folder: &Path, access: &Access) -> Option<String> {
    resolve_creatable_md(href, folder, access)
        .ok()
        .map(|path| display_path(&path))
}

/// Creates a missing relative Markdown file (and any missing parent directories inside the open
/// workspace root), grants it to `access`, and returns its display path.
pub(crate) fn create_missing_md(
    href: &str,
    folder: &Path,
    access: &mut Access,
) -> Result<String, AppError> {
    let target = resolve_creatable_md(href, folder, access)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
    {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(AppError::Io(error)),
    }
    let granted = access.grant_file(&target)?;
    Ok(display_path(&granted.path))
}

/// For each target, whether it is a relative path to a file that is not there. Refused, web and
/// anchor targets are not missing: the guard has its own answer for those.
pub(crate) fn missing(hrefs: &[String], folder: &Path, fs: &impl FileSystem) -> Vec<bool> {
    hrefs
        .iter()
        .map(|href| matches!(target_of(href, folder, fs), Ok(Target::Missing(_))))
        .collect()
}

/// Follows `href`, written in a document in `folder`. Web and mail links and images open at once;
/// another file opens in its default app only when `confirmed`; a Markdown file is granted through
/// `grant` (which returns the path the page may open it by) and never opened outside the app.
pub(crate) fn follow(
    href: &str,
    folder: &Path,
    confirmed: bool,
    fs: &impl FileSystem,
    opener: &impl Opener,
    grant: impl FnOnce(&Path) -> Result<String, AppError>,
) -> Result<Followed, AppError> {
    match target_of(href, folder, fs).map_err(|refusal| AppError::LinkRefused(refusal.as_str()))? {
        Target::Anchor(fragment) => Ok(Followed::Anchor { fragment }),
        Target::Web(url) => {
            opener.open(&url)?;
            Ok(Followed::Opened)
        }
        Target::Missing(path) => Err(AppError::Io(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            display_path(&path),
        ))),
        Target::File {
            path,
            kind,
            fragment,
            place,
        } => {
            // No default app can be told a line, so a text file with one is read here, where
            // nothing in it can run. A file that holds no text goes to its app, as before.
            let read_here = kind == FileKind::Markdown
                || (kind == FileKind::Other && place.is_some() && !is_known_binary(&path));
            if read_here {
                return Ok(Followed::Document {
                    path: grant(&path)?,
                    fragment,
                    line: place.map(|place| place.line),
                    column: place.and_then(|place| place.column),
                });
            }
            if kind == FileKind::Other && !confirmed {
                return Err(AppError::NeedsConfirmation(display_path(&path)));
            }
            // The OS gets the plain spelling: some handlers cannot read `\\?\` paths.
            opener.open(&Approved::file(Path::new(&display_path(&path))))?;
            Ok(Followed::Opened)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::guard::tests::{CountingFs, Lcg, folder};
    use super::*;
    use std::cell::RefCell;
    use std::path::PathBuf;

    #[derive(Default)]
    struct RecordingOpener {
        opened: RefCell<Vec<String>>,
    }

    impl Opener for RecordingOpener {
        fn open(&self, target: &Approved) -> Result<(), AppError> {
            self.opened.borrow_mut().push(target.as_str().to_owned());
            Ok(())
        }
    }

    fn no_grant(_: &Path) -> Result<String, AppError> {
        panic!("nothing in this test may be granted")
    }

    fn is_allowed_web(target: &str) -> bool {
        target.starts_with("http://")
            || target.starts_with("https://")
            || target.starts_with("mailto:")
    }

    /// Every scheme in `tests/fixtures/hostile.md`, and others Windows hands to a handler.
    const HOSTILE: &[&str] = &[
        "ms-msdt:/id/TestOnly",
        r"search-ms:query=hostile&crumb=location:\\host.invalid\share",
        "javascript:alert(1)",
        "vbscript:msgbox(1)",
        "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
        "file:///C:/Windows/System32/calc.exe",
        "JaVaScRiPt:alert(1)",
        " javascript:alert(1)",
        "java\tscript:alert(1)",
        "java\nscript:alert(1)",
        "javascript%3Aalert(1)",
        "ms-settings:",
        "ms-excel:ofe|u|https://example.invalid/a.xlsx",
        "shell:startup",
        "mk:@MSITStore:C:\\x.chm::/a.htm",
        "its:C:\\x.chm::/a.htm",
        "res://ieframe.dll/",
        "about:blank",
        "ftp://example.invalid/",
        "smb://host.invalid/share",
        "tel:123",
        "steam://run/1",
        "x-apple.systempreferences:",
        "https:\\\\example.com",
        "http:example.com",
        "https://user:pass@example.com/",
        "https://example.com@evil.invalid/",
        "mailto://x",
        "mailto:",
    ];

    /// A folder with a code file, a note, a binary and a script, all of which exist.
    fn code_folder() -> CountingFs {
        CountingFs {
            files: ["calc.ts", "note.md", "doc.pdf", "run.js", "Makefile"]
                .map(|name| folder().join(name))
                .into_iter()
                .chain([folder().join("src").join("calc.ts")])
                .collect(),
            ..CountingFs::default()
        }
    }

    fn document(href: &str) -> (String, Option<String>, Option<u32>, Option<u32>) {
        let opener = RecordingOpener::default();
        let outcome = follow(href, &folder(), false, &code_folder(), &opener, |path| {
            Ok(path.to_string_lossy().into_owned())
        });
        assert!(opener.opened.borrow().is_empty(), "{href:?} left the app");
        match outcome {
            Ok(Followed::Document {
                path,
                fragment,
                line,
                column,
            }) => (path, fragment, line, column),
            other => panic!("{href:?} gave {other:?}"),
        }
    }

    #[test]
    fn line_suffix() {
        let near = folder().join("calc.ts").to_string_lossy().into_owned();
        let deep = folder().join("src").join("calc.ts");
        let deep = deep.to_string_lossy().into_owned();
        for (href, path, fragment, line, column) in [
            ("calc.ts:548", &near, None, Some(548), None),
            ("calc.ts:5:9", &near, None, Some(5), Some(9)),
            ("calc.ts#L12", &near, Some("L12"), Some(12), None),
            ("calc.ts#L12-L20", &near, Some("L12-L20"), Some(12), None),
            ("calc.ts#l5", &near, Some("l5"), Some(5), None),
            ("src/calc.ts:56", &deep, None, Some(56), None),
            (r"src\calc.ts:56", &deep, None, Some(56), None),
            ("./src/calc.ts:56:2", &deep, None, Some(56), Some(2)),
            ("<src/calc.ts#L3>", &deep, Some("L3"), Some(3), None),
            (
                "calc.ts:99999999999999999999",
                &near,
                None,
                Some(u32::MAX),
                None,
            ),
        ] {
            assert_eq!(
                document(href),
                (path.clone(), fragment.map(str::to_owned), line, column),
                "{href:?}"
            );
            assert_eq!(
                missing(&[href.to_owned()], &folder(), &code_folder()),
                [false],
                "{href:?}"
            );
        }
        // A Markdown file keeps its fragment, so a heading of that name can win on the page.
        let (_, fragment, line, _) = document("note.md#L5");
        assert_eq!((fragment.as_deref(), line), (Some("L5"), Some(5)));
        let (_, fragment, line, _) = document("note.md:4");
        assert_eq!((fragment, line), (None, Some(4)));
        // A path with a slash needs no extension.
        assert_eq!(document("./Makefile:2").2, Some(2));
        // Without the file the link is broken, like any other.
        for href in ["gone.ts:5", "src/gone.ts#L5", "../calc.ts:1"] {
            assert_eq!(
                missing(&[href.to_owned()], &folder(), &code_folder()),
                [true],
                "{href:?}"
            );
        }
        // No line: another file still asks before its default app opens it, and so does a file
        // that holds no text.
        for href in ["calc.ts", "calc.ts#intro", "doc.pdf#L5", "doc.pdf:5"] {
            let outcome = follow(
                href,
                &folder(),
                false,
                &code_folder(),
                &RecordingOpener::default(),
                no_grant,
            );
            assert!(
                matches!(outcome, Err(AppError::NeedsConfirmation(_))),
                "{href:?} gave {outcome:?}"
            );
        }
    }

    #[test]
    fn line_suffix_refusals() {
        // The hostile targets, each also with every form of suffix added.
        let hostile = [
            r"C:\x.md",
            "C:/dir/calc.ts",
            "c:calc.ts",
            "C%3A/calc.ts",
            "calc.ts:stream",
            "calc.ts::$DATA",
            "calc.ts:stream:$DATA",
            "src/calc.ts:stream",
            "calc.ts%3Astream",
            r"\\host\share\a.ts",
            "//host/share/a.ts",
            "%5C%5Chost%5Cshare",
            "/etc/passwd",
            "javascript:alert(1)",
            "file:///C:/x.ts",
            "ms-msdt:/id/x",
            "https:\\\\example.com",
            "run.js",
            "evil.exe",
            "foo.com",
        ];
        let suffixes = ["", ":5", ":5:6", "#L5", "#L5-L6"];
        for target in hostile {
            for suffix in suffixes {
                refused(&format!("{target}{suffix}"));
            }
        }
        // Only plain digits written after a plain colon count.
        for target in [
            "calc.ts:",
            "calc.ts:5:",
            "calc.ts:a",
            "calc.ts:5a",
            "calc.ts:-5",
            "calc.ts:+5",
            "calc.ts: 5",
            "calc.ts:5-6",
            "calc.ts:\u{0665}",
            "calc.ts:1:2:3",
            "calc.ts%3A5",
            "calc.ts%3A:5",
            "calc.ts:%35",
            "src/:5",
            "src\\:5",
            "..:5",
            ".:5",
            ":5",
            "tel:123",
            "Makefile:12",
            "C:12",
            "x:1",
        ] {
            refused(target);
        }
        // A fragment that is not a line form names no line.
        for target in [
            "calc.ts#L",
            "calc.ts#L5x",
            "calc.ts#L5-",
            "calc.ts#L5-6",
            "calc.ts#5",
        ] {
            let lexical = guard::classify(target).expect("a plain link");
            assert!(
                matches!(lexical, guard::Lexical::Relative { place: None, .. }),
                "{target:?}"
            );
        }
    }

    fn refused(href: &str) {
        let opener = RecordingOpener::default();
        let outcome = follow(href, &folder(), true, &code_folder(), &opener, no_grant);
        assert!(
            matches!(outcome, Err(AppError::LinkRefused(_))),
            "{href:?} gave {outcome:?}"
        );
        assert!(opener.opened.borrow().is_empty(), "{href:?} was opened");
    }

    #[test]
    fn opener_schemes_hostile_table_never_reaches_the_opener() {
        for &href in HOSTILE {
            let opener = RecordingOpener::default();
            let fs = CountingFs::default();
            let outcome = follow(href, &folder(), true, &fs, &opener, no_grant);
            assert!(outcome.is_err(), "{href:?} gave {outcome:?}");
            assert!(opener.opened.borrow().is_empty(), "{href:?} was opened");
        }
    }

    #[test]
    fn opener_schemes_allows_the_three_in_any_case() {
        for (href, expected) in [
            ("https://example.com/a b", "https://example.com/a%20b"),
            ("HTTP://example.com", "http://example.com"),
            ("hTtPs://example.com/é", "https://example.com/%C3%A9"),
            ("MailTo:a@example.com", "mailto:a@example.com"),
            ("<https://example.com/x>", "https://example.com/x"),
            ("  https://example.com  ", "https://example.com"),
        ] {
            let opener = RecordingOpener::default();
            let outcome = follow(
                href,
                &folder(),
                false,
                &CountingFs::default(),
                &opener,
                no_grant,
            );
            assert_eq!(outcome.ok(), Some(Followed::Opened), "{href:?}");
            assert_eq!(*opener.opened.borrow(), [expected], "{href:?}");
        }
    }

    #[test]
    fn opener_schemes_property_only_three_schemes_ever_reach_the_opener() {
        let schemes = [
            "http",
            "https",
            "mailto",
            "HTTP",
            "Https",
            "MAILTO",
            "javascript",
            "vbscript",
            "data",
            "file",
            "ms-msdt",
            "search-ms",
            "ms-settings",
            "shell",
            "about",
            "ftp",
            "smb",
            "tel",
            "sms",
            "steam",
            "zoommtg",
            "ms-word",
            "jar",
            "view-source",
            "blob",
            "x",
            "c",
            "a+b",
            "https.evil",
            "http-x",
            "mailto2",
            "hxxp",
            "ht",
            "httpss",
        ];
        let separators = [
            "://", ":", ":\\\\", ":/", "%3A//", ": //", "://\t", "\u{0}://",
        ];
        let noise = [
            "", " ", "\t", "\n", "\u{1}", "\u{7f}", "%20", "<", "\u{feff}",
        ];
        let rests = [
            "example.com/",
            "host.invalid/share",
            "@evil.invalid",
            "user@example.com",
            "a@b.c",
            "",
            "/x",
            "\\\\host\\share",
            "%5C%5Chost",
            "example.com/a b é",
        ];
        let mut rng = Lcg(0x5EED_0016);
        let (mut reached, mut runs) = (0, 0);
        for _ in 0..20_000 {
            runs += 1;
            let mut scheme = rng.pick(&schemes).to_owned();
            // Sometimes hide noise inside the scheme itself.
            if rng.below(5) == 0 && scheme.len() > 1 {
                let at = rng.below(scheme.len() - 1) + 1;
                scheme.insert_str(at, rng.pick(&noise));
            }
            let href = format!(
                "{}{}{}{}",
                rng.pick(&noise),
                scheme,
                rng.pick(&separators),
                rng.pick(&rests)
            );
            let opener = RecordingOpener::default();
            let fs = CountingFs::default();
            let _ = follow(&href, &folder(), true, &fs, &opener, |_| Ok(String::new()));
            for target in opener.opened.borrow().iter() {
                reached += 1;
                assert!(is_allowed_web(target), "{href:?} opened {target:?}");
                assert!(
                    target.bytes().all(|b| b.is_ascii_graphic()),
                    "{href:?} opened {target:?}, which is not plain ASCII"
                );
                assert!(!target.contains('\\'), "{href:?} opened {target:?}");
            }
        }
        // The check must be able to fail: plenty of runs did reach the opener.
        assert!(
            reached >= 100,
            "only {reached} of {runs} runs reached the opener"
        );
    }

    fn files_fs(names: &[&str]) -> CountingFs {
        CountingFs {
            files: names.iter().map(|name| folder().join(name)).collect(),
            ..CountingFs::default()
        }
    }

    #[test]
    fn default_app_policy_by_file_type() {
        // Markdown opens in a tab and images open with no question; everything else asks.
        let asks = [
            "a.pdf", "a.txt", "a.docx", "a.svg", "a.html", "README", "a.PDF", "a.zip",
        ];
        let opens = ["a.png", "a.JPG", "a.gif", "a.webp"];
        let refused = [
            "a.exe",
            "a.EXE",
            "installer.lnk",
            "payload.hta",
            "run.bat",
            "a.cmd",
            "a.ps1",
            "a.vbs",
            "a.js",
            "a.msi",
            "a.scr",
            "a.reg",
            "a.url",
            "a.jar",
            "a.iso",
            "a.app",
            "a.sh",
        ];
        let mut all: Vec<&str> = vec!["a.md", "a.markdown"];
        all.extend(asks.iter().chain(&opens).chain(&refused));
        let fs = files_fs(&all);

        for name in ["a.md", "a.markdown"] {
            let opener = RecordingOpener::default();
            let granted = RefCell::new(None);
            let outcome = follow(name, &folder(), false, &fs, &opener, |path| {
                *granted.borrow_mut() = Some(path.to_path_buf());
                Ok("granted".into())
            });
            assert_eq!(
                outcome.ok(),
                Some(Followed::Document {
                    path: "granted".into(),
                    fragment: None,
                    line: None,
                    column: None
                }),
                "{name}"
            );
            assert_eq!(*granted.borrow(), Some(folder().join(name)));
            assert!(
                opener.opened.borrow().is_empty(),
                "{name} must never open outside the app"
            );
        }
        for name in opens {
            let opener = RecordingOpener::default();
            assert_eq!(
                follow(name, &folder(), false, &fs, &opener, no_grant).ok(),
                Some(Followed::Opened),
                "{name}"
            );
            assert_eq!(opener.opened.borrow().len(), 1, "{name}");
        }
        for name in asks {
            let opener = RecordingOpener::default();
            let first = follow(name, &folder(), false, &fs, &opener, no_grant);
            assert!(
                matches!(first, Err(AppError::NeedsConfirmation(_))),
                "{name} must ask first, got {first:?}"
            );
            assert!(
                opener.opened.borrow().is_empty(),
                "{name} opened before the answer"
            );
            assert_eq!(
                follow(name, &folder(), true, &fs, &opener, no_grant).ok(),
                Some(Followed::Opened),
                "{name}"
            );
            assert_eq!(opener.opened.borrow().len(), 1, "{name}");
        }
        for name in refused {
            let opener = RecordingOpener::default();
            let outcome = follow(name, &folder(), true, &fs, &opener, no_grant);
            assert!(
                matches!(outcome, Err(AppError::LinkRefused("executable"))),
                "{name} gave {outcome:?}"
            );
            assert!(opener.opened.borrow().is_empty(), "{name} was opened");
        }
    }

    #[test]
    fn default_app_policy_reads_the_resolved_name_not_the_written_one() {
        // A link written as a PDF that resolves to a program is refused, even when confirmed.
        let written = folder().join("doc.pdf");
        let fs = CountingFs {
            redirects: vec![(written, PathBuf::from(r"C:\Windows\System32\calc.exe"))],
            ..CountingFs::default()
        };
        let opener = RecordingOpener::default();
        let outcome = follow("doc.pdf", &folder(), true, &fs, &opener, no_grant);
        assert!(
            matches!(outcome, Err(AppError::LinkRefused("executable"))),
            "{outcome:?}"
        );
        // Windows drops trailing dots, so a resolved `run.bat.` would run `run.bat`.
        assert_eq!(guard::kind_of(Path::new("run.bat.")), None);
        assert_eq!(guard::kind_of(Path::new("run.bat . ")), None);
        assert!(opener.opened.borrow().is_empty());
    }

    #[test]
    fn default_app_policy_refuses_the_hostile_fixture_links() {
        let fs = files_fs(&["installer.lnk", "payload.hta", "run.bat"]);
        for href in [
            "installer.lnk",
            "payload.hta",
            "run.bat",
            r"..\..\Windows\System32\calc.exe",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            let opener = RecordingOpener::default();
            let outcome = follow(href, &folder(), true, &fs, &opener, no_grant);
            assert!(
                matches!(outcome, Err(AppError::LinkRefused(_))),
                "{href} gave {outcome:?}"
            );
            assert!(opener.opened.borrow().is_empty(), "{href}");
            // The name alone settles it, so the disk is never asked.
            assert_eq!(fs.calls.get(), 0, "{href} touched the file system");
        }
    }

    #[test]
    fn missing_marks_only_relative_targets_that_are_not_there() {
        let fs = files_fs(&["a.md", "sub/b.md", "a.png"]);
        let hrefs: Vec<String> = [
            "a.md",
            "sub/b.md#x",
            "a.png",
            "gone.md",
            "sub/gone.md#x",
            "#nowhere",
            "https://example.invalid/missing",
            r"\\host\share\gone.md",
            "javascript:x",
        ]
        .iter()
        .map(|href| (*href).to_owned())
        .collect();
        assert_eq!(
            missing(&hrefs, &folder(), &fs),
            [false, false, false, true, true, false, false, false, false]
        );
    }

    #[test]
    fn describe_reports_each_kind_without_opening_or_granting() {
        let fs = files_fs(&["a.md", "a.png", "a.pdf"]);
        let path = |name: &str| display_path(&folder().join(name));
        assert_eq!(
            describe("a.md#x", &folder(), &fs),
            LinkInfo::Markdown {
                path: path("a.md"),
                fragment: Some("x".into())
            }
        );
        assert_eq!(
            describe("a.png", &folder(), &fs),
            LinkInfo::Image {
                path: path("a.png")
            }
        );
        assert_eq!(
            describe("a.pdf", &folder(), &fs),
            LinkInfo::File {
                path: path("a.pdf")
            }
        );
        assert_eq!(
            describe("b.md", &folder(), &fs),
            LinkInfo::Missing { path: path("b.md") }
        );
        assert_eq!(
            describe("#Top", &folder(), &fs),
            LinkInfo::Anchor {
                fragment: "Top".into()
            }
        );
        assert_eq!(
            describe("https://example.com", &folder(), &fs),
            LinkInfo::Web {
                url: "https://example.com".into()
            }
        );
        assert_eq!(
            describe(r"\\host\share", &folder(), &fs),
            LinkInfo::Refused { reason: "network" }
        );
    }

    #[test]
    fn anchor_check_validates_cross_file_dirty_buffers_and_line_suffixes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = std::fs::canonicalize(dir.path()).expect("canonical");
        let target = root.join("api.md");
        std::fs::write(&target, "# API Reference\n\n## Endpoints\n\n## Endpoints\n")
            .expect("write api.md");
        let ignore_case = crate::platform::Platform::paths_ignore_case(&crate::platform::current());
        let hrefs: Vec<String> = [
            "api.md#endpoints",
            "api.md#endpoints-1",
            "api.md#missing-section",
            "api.md#L3",
            "api.md#L1-L4",
            "gone.md#anything",
            "api.md",
            "https://example.com/#nope",
        ]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
        let results = check_detailed(&hrefs, &root, &[], ignore_case, &guard::RealFileSystem);
        assert_eq!(
            results,
            vec![
                None,
                None,
                Some(LinkProblem::MissingHeading {
                    fragment: "missing-section".into()
                }),
                None,
                None,
                Some(LinkProblem::MissingFile),
                None,
                None,
            ]
        );

        // Dirty open buffer overrides disk headings.
        let dirty = vec![(
            target.clone(),
            "# API Reference\n\n## Missing Section\n".to_owned(),
        )];
        let dirty_results =
            check_detailed(&hrefs, &root, &dirty, ignore_case, &guard::RealFileSystem);
        assert_eq!(
            dirty_results[0],
            Some(LinkProblem::MissingHeading {
                fragment: "endpoints".into()
            })
        );
        assert_eq!(dirty_results[2], None);
    }

    #[test]
    fn create_missing_md_creates_nested_inside_root_and_refuses_unsafe_or_outside() {
        let dir = tempfile::tempdir().expect("tempdir");
        let ws = dir.path().join("workspace");
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&ws).expect("ws");
        std::fs::create_dir_all(&outside).expect("outside");
        let ws_canon = std::fs::canonicalize(&ws).expect("canon");
        let ignore_case = crate::platform::Platform::paths_ignore_case(&crate::platform::current());
        let mut access = Access::new(ignore_case);
        access.grant_root(&ws_canon).expect("grant root");

        // Creatable inside root, including missing parent directories.
        assert!(can_create_missing_md("./nested/arch.md", &ws_canon, &access).is_some());
        let created =
            create_missing_md("./nested/arch.md", &ws_canon, &mut access).expect("create");
        assert!(Path::new(&created).is_file());
        assert!(access.check(Path::new(&created)).is_ok());

        // Refuses outside-root, non-Markdown, UNC, absolute, device, and executable targets.
        for bad in [
            "../outside/leak.md",
            "notes.txt",
            "run.bat",
            "evil.exe",
            "con.md",
            r"\\host\share\a.md",
            "C:/temp/abs.md",
            "/etc/a.md",
            "https://example.com/a.md",
            "#only-anchor",
        ] {
            assert!(
                can_create_missing_md(bad, &ws_canon, &access).is_none(),
                "{bad} should not be creatable"
            );
            assert!(
                create_missing_md(bad, &ws_canon, &mut access).is_err(),
                "{bad} must be refused"
            );
        }
        assert!(!outside.join("leak.md").exists());
        assert!(!ws_canon.join("notes.txt").exists());
    }
}
