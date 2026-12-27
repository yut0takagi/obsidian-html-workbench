# HTML Workbench

Open, embed, annotate, edit, and export the HTML files in your vault. Desktop only.

[日本語](README.ja.md)

![Notes on a page, with numbered markers and a button that copies them as a request](images/annotate.png)

## Features

- **Open**: Click an `.html` or `.htm` file to see the real page, with its styles and scripts. The page reloads when the file, or a stylesheet or image it uses, changes on disk.
- **Embed**: Write `![[page.html]]` in a note. Use `![[page.html|600x400]]` to set the size.
- **Annotate**: Click an element and describe what should change. **Copy request** turns your notes into a prompt with line numbers and tags, ready to paste into an AI assistant.
- **Edit text**: Click text, change it, and press Enter. Only that text changes in the file; everything else stays as it was.
- **Export**: Save the page as an A4 PDF or a full-page PNG next to the file. Existing files are never overwritten.
- **Gallery**: Browse every HTML file in the vault as thumbnails, and search by title, text, or path.

![The gallery, showing six HTML files as thumbnails](images/gallery.png)

The interface is in English or Japanese, following your Obsidian language.

## Limits

- Text drawn by a script cannot be edited, because it is not in the HTML source. The plugin tells you and saves nothing.
- Content inside an iframe in the page cannot be annotated or edited.
- HTML files that are not UTF-8 can be viewed but not edited.

## Privacy and security

- **Network use**: The plugin itself sends nothing and has no telemetry. The HTML files you open can load remote content, such as web fonts or scripts from a CDN, just as they would in a browser. This also applies to embeds and to the pages the gallery renders for thumbnails.
- **Scripts**: Scripts in your HTML files run when a page is opened, embedded, or rendered for a thumbnail. Pages run in a separate process without access to Node.js or Obsidian. Keep files you do not trust out of the gallery with **Folders to leave out of the gallery** in the settings.
- **Files outside your vault**: Backups made before each text edit (the latest 10 per file) and gallery thumbnails are stored in `html-workbench` inside Obsidian's application data folder. They are kept there so they do not clutter or sync with your vault. Settings has a button that opens the backup folder.
- **Links**: Links to files in your vault open in Obsidian. Web and email links open in your default apps.

## Development

```bash
npm install
npm run check   # lint, types, tests, build
npm run smoke   # drives a real Obsidian on a throwaway vault
```

## License

[MIT](LICENSE). Bundles [parse5](https://github.com/inikulin/parse5) (MIT) and [entities](https://github.com/fb55/entities) (BSD-2-Clause).
