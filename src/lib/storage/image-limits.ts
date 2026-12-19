// What an uploaded image may be, kept apart from images.ts so a browser
// component can import it without pulling sharp into the client bundle.
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";
export const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
