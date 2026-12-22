# GitHub Direct Repository Storage App

This project stores and shares all data directly inside `data.json` in your GitHub repository — **zero `localStorage` is used**. Every PC that opens the app reads and writes the exact same live data.

## Files Included
- `index.html` — App interface
- `style.css` — Styling
- `app.js` — GitHub Contents API read/write logic (in-memory token only)
- `data.json` — Repository data store
- `.gitignore` — Keeps local secrets/env files out of Git

## Setup Instructions
1. Create a **Private** repository on GitHub (e.g. `my-app-data`).
2. Upload or push all files from this folder to the `main` branch.
3. On GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
4. Generate a token scoped **only to this repository** with **Contents: Read and write** permission.
5. Open `index.html` in a browser on any PC (or enable GitHub Pages on the repo).
6. Enter your GitHub username, repository name, and token, then click **Connect & Load Data**.
