//! What kind of file a path is, decided once here so the page never guesses from a name.
//!
//! Markdown opens in the live editor, an image opens in an image tab, and every other file opens
//! as plain source. The extension alone picks the tab. Whether a file may be opened as text at all
//! is judged by its extension and then by its first bytes (see [`looks_binary`]); one in an
//! encoding the app does not write opens read-only through the usual document rules.

use serde::Serialize;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum FileKind {
    Markdown,
    /// Anything else, shown as plain source.
    Text,
    Image,
}

impl FileKind {
    /// The name the page knows it by.
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Markdown => "markdown",
            Self::Text => "text",
            Self::Image => "image",
        }
    }
}

/// Extensions the app edits as Markdown. The open dialog's first filter lists the same ones, and
/// the page's `isMarkdownName` keeps the same list.
const MARKDOWN: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx"];

/// Extensions of images the webview can draw. An SVG is drawn through `<img>`, which never runs
/// its scripts.
const IMAGES: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif",
];

/// Extensions of files that hold no text: compiled objects, archives, media, fonts. A text search
/// leaves them out without opening them, which is most of the files in a build folder and the
/// slowest thing to look at on a disk with a virus scanner. SVG is not here: it is text.
const BINARY: &[&str] = &[
    "o", "obj", "a", "lib", "rlib", "rmeta", "exe", "dll", "so", "dylib", "pdb", "ilk", "class",
    "jar", "pyc", "wasm", "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "png", "jpg", "jpeg",
    "gif", "webp", "bmp", "ico", "avif", "pdf", "mp3", "mp4", "mov", "avi", "mkv", "wav", "flac",
    "woff", "woff2", "ttf", "otf", "eot",
];

/// Whether the extension alone says the file is not text.
pub(crate) fn is_known_binary(path: &Path) -> bool {
    is_one_of(path, BINARY)
}

fn is_one_of(path: &Path, list: &[&str]) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| list.iter().any(|name| name.eq_ignore_ascii_case(extension)))
}

/// How much of a file is read before it is called binary.
pub(crate) const SNIFF: usize = 8192;

/// Whether the text starts with the byte-order mark of either UTF-16.
pub(crate) fn has_utf16_mark(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\xFF\xFE") || bytes.starts_with(b"\xFE\xFF")
}

/// A NUL in the start of a file that carries no UTF-16 mark.
pub(crate) fn looks_binary(head: &[u8]) -> bool {
    head.contains(&0) && !has_utf16_mark(head)
}

/// The kind a file opens as, by its extension.
pub(crate) fn kind_of(path: &Path) -> FileKind {
    if is_one_of(path, MARKDOWN) {
        FileKind::Markdown
    } else if is_one_of(path, IMAGES) {
        FileKind::Image
    } else {
        FileKind::Text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_images_and_everything_else_are_told_apart_whatever_the_case() {
        for name in ["a.md", "A.MD", "b.markdown", "c.mdown", "d.mkd", "e.mdx"] {
            assert_eq!(kind_of(Path::new(name)), FileKind::Markdown, "{name}");
        }
        for name in [
            "a.png", "A.PNG", "b.jpg", "c.jpeg", "d.gif", "e.webp", "f.svg", "g.bmp", "h.ico",
            "i.avif",
        ] {
            assert_eq!(kind_of(Path::new(name)), FileKind::Image, "{name}");
        }
        for name in [
            "a.txt",
            "b.rs",
            "noext",
            ".gitignore",
            "c.md.bak",
            "d.pngx",
            "e.exe",
        ] {
            assert_eq!(kind_of(Path::new(name)), FileKind::Text, "{name}");
        }
    }

    #[test]
    fn extensions_that_hold_no_text_are_known_whatever_the_case() {
        for name in ["a.o", "A.EXE", "b.rlib", "c.PNG", "d.woff2", "e.tar.gz"] {
            assert!(is_known_binary(Path::new(name)), "{name}");
        }
        for name in [
            "a.svg", "b.rs", "c.md", "d.json", "noext", ".o", "e.dat", "f.bin",
        ] {
            assert!(!is_known_binary(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn a_name_that_is_only_an_extension_is_text() {
        // A dotfile has no extension: `.md` is a name, not Markdown.
        assert_eq!(kind_of(Path::new(".md")), FileKind::Text);
        assert_eq!(kind_of(Path::new("dir.png/readme")), FileKind::Text);
    }
}
