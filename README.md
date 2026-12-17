# JB Scan

JB Scan turns photos of paper pages into one clean PDF. Take a picture of each page with the phone camera, or choose photos you already have. JB Scan finds the edges of each page, straightens it, makes the paper white and puts all the pages in one PDF, in the order you choose. Everything happens in the browser: nothing is uploaded, there is no server, no database and no sign-in, and after the first visit it works with no internet at all.

Live at https://jbsam8284.github.io/JBScan/

## What it does

- Scan with the camera: one page after another, with a page count, the last page's thumbnail and a light button on phones that have one. Where the browser cannot open the camera inside the page, the phone's own camera app opens instead.
- Or choose photos from the gallery, or drop them on the page (JPG, PNG, WebP, and HEIC where the browser can open it). Several at once.
- Finds the page in each photo and shows "Check corners" when the edges were not clear.
- Drag the four corners to fix a page, with a magnifier under your finger. Arrow keys move a focused corner too. "Find the page" and "Whole photo" buttons.
- Straightens the page, like a flatbed scanner would see it.
- Looks: Clean colour (white paper, coloured ink kept), Original, Greyscale, and Black and white. For one page or every page.
- Pages screen: move a page earlier or later, turn it a quarter at a time, retake it with the camera, or delete it.
- PDF: A4, Letter, or the size of the pictures; no, small or wide white border; smaller, balanced or sharper quality; your own file name. Wide pages are laid sideways on A4 and Letter. Save, share on phones that allow it, or open.
- Three invented sample pages to try it: a letter on a desk, a table photographed sideways, and a receipt.
- Installs as an app on phones and computers and works offline. Light and dark themes.

## Files

- `index.html` the page
- `js/engine.js` finding the page, straightening, the looks and the PDF page layout (no page code; can be tested on its own with Node)
- `js/app.js` screens, the camera, the corner editor and making the PDF
- `lib/pdf-lib.min.js` pdf-lib 1.17.1 (MIT licence, see `lib/LICENSE-pdf-lib.txt`), kept here so nothing is loaded from other sites
- `css/app.css` the styles
- `samples/` the three invented sample pages
- `sw.js` offline support; `manifest.webmanifest` and `icons/` for installing

## Putting it on GitHub Pages

1. Upload everything in this folder to a repository, keeping the folders as they are. Include the empty `.nojekyll` file.
2. In the repository's Settings, open Pages, choose "Deploy from a branch", pick the main branch and the root folder, and save.
3. After a minute the app is live at `https://<your-user-name>.github.io/<repository-name>/`.

To try it on a computer first, run `python3 -m http.server` in this folder and open `http://localhost:8000/`. The camera works on `localhost` and on `https` addresses only.

## After changing any file

Open `sw.js` and change `VERSION` (for example from `v1` to `v2`). Installed copies then pick up the new files the next time they open with internet.

## Methods

- Finding the page: the photo is shrunk to about 400 pixels. Each pixel gets a "paper" score, bright and not colourful. The scores are blurred and split into paper and not paper (Otsu's threshold). Specks are removed, holes such as text are filled, and the largest piece is kept. The four corners are the largest four-sided shape inside the outline of that piece, then each side is fitted to the edge points near it. The page counts as found when it covers between a tenth and almost all of the photo and fills its four-sided shape well.
- Straightening: a perspective transform (homography) from the four corners to a rectangle whose sides are the average lengths of the page's opposite edges, with bilinear sampling. When the result is much smaller than the photo, the photo is shrunk first so fine print stays smooth.
- Looks: the paper's brightness is measured in blocks across the page (a bright level in each block), smoothed, and every pixel is divided by the paper around it. That removes shadows. Clean colour and Greyscale then whiten the paper and deepen the ink a little; Black and white uses a soft threshold.
- PDF: each page is saved as a JPG and placed on its own PDF page. "Size of the pictures" makes the longest side 11 inches.

Photos stay on the device and are kept only while JB Scan is open. Save the PDF before closing it.
