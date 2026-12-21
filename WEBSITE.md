# HK Downloader website

Open [website/index.html](website/index.html) directly in a browser to preview the page. The Windows buttons download the local installer directly from `dist/HK Downloader Setup 2.0.7.exe` when opened over `file:` or served from the repository root.

## Publish

1. When ready to distribute v2.0.7, create or update the release tagged `v2.0.7` at [HK-DOWN releases](https://github.com/HKDEVS-2007/HK-DOWN/releases/new). Attach the installer from `dist/`. Mark it as the latest stable release.
2. Upload only the `website` directory to [Netlify Drop](https://app.netlify.com/drop). The directory contains its own index.html, fonts, graphics and scripts. For a Git-connected site set the publish directory to `website` and leave the build command empty.
3. Check the version below the live download button. The site fetches the newest published release automatically from GitHub and highlights v2.0.7.

When served over HTTP or HTTPS, the page looks up the newest stable release in HKDEVS-2007/HK-DOWN. It prefers a Windows setup EXE and falls back to a ZIP. An API failure sends visitors to the GitHub release page. Versioned tags like `v2.0.7` with short plain-text release notes will also populate the newest changelog entry. Screenshots and older changelog entries are curated in the site.

## Maintain

The finished website needs no build step. The optional source tools are in `.site-tools`. From the repository root on Windows with the desktop dependencies installed, run:

```powershell
npm.cmd ci --prefix .site-tools
node .site-tools/build.cjs
node_modules\.bin\electron.cmd .site-tools/screens.cjs
node_modules\.bin\electron.cmd .site-tools/check.cjs
```

The first script bundles Three.js and copies font and icon assets. The second captures the actual Electron renderer with sample content. The last writes the reduced-motion WebP image, viewport previews and tests download routing using simulated release data. Update the local filename and size check when changing the local build. Keep the Three.js and font license files with the site. The platform marks are from Simple Icons.
