# FRAME STUDIO

Offline Georgian window and door order editor.

## Usage
Download `index.html` and open it in Chrome or Edge. No server, internet connection or external dependencies required.

Features: SVG visual layout with vertical/horizontal mullions, opening directions, customer/order details, browser localStorage, JSON backup/import, and A4 printing via browser Save as PDF.

## Important
Browser storage is device/browser-specific; regularly export JSON backups. This is an initial compact implementation and needs further testing and refinement before production use.

## Planned
Drag handles, custom dimensions for each section, multiple constructions per order, hardware catalog, improved print layout, PDF pagination, price calculations and order management.


## Assisted drawing recognition
The optional recognition tool accepts a drawing photo or the first page of a PDF. It detects a dominant rectangular frame and strong internal horizontal/vertical lines, and attempts to read dimensions and door labels with OCR. The user must review the overlay and confirm dimensions before adding geometry. PDF.js and Tesseract.js are loaded from public CDNs on demand, so this optional feature requires an internet connection; the drawing analysis itself runs in the browser.
