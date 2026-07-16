# Markling

**Markling** is a web-based note-taking application that uses plain Markdown files (`.md`) on the filesystem as the main storage format. Notes and documents are not locked-in into a proprietary format.

## Requirements

The main, informal features that the app should have are:

1. Notes stored as plain Markdown files (`.md`) on filesystem
2. Attachments such as images and documents stored as-is on filesystem
3. Robust Markdown support through the use of a well-known, actively maintained Markdown editor with an Open Source license
   * Automatic handling of links to other notes with double square brackets (`[[Note Name]]` or `[[Note Name|Display Text]]`)
   * Automatic parsing of external links with various protocols (`https:\\<link>`, `mailto:<mail>`, etc.)
   * The editor should have an explicit editing mode and a Save action; notes open in display mode with rendered Markdown
   * To-do items created with the syntax `* [ ]` or `1. [ ]` can be checked and unchecked without entering edit mode
4. Support for applying hashtags to notes, such as `#myTag`
5. Full-text indexing and search on note contents, names, and hashtags, as well as attachment names using a well-known, actively maintained search engine with an Open Source license
6. Support for special tags or syntax for some basic customizations, like "list of all tags" or "list of all pages with a certain tag" or "list of all pages with a certain search query"
7. Support for custom attribute tags with the syntax `[attributeName: Attribute Value]` right in the note content; these attributes are indexed as well and can be queried
8. Customizable styles (colors, fonts, and other "basic" things) via additional, custom CSS
9. Built-in authentication and multi-user support (all users have the same permissions)
10. Basic REST API for note and attachment manipulation
11. Robust, first-class mobile experience

### Functional Requirements

### Technical Requirements
