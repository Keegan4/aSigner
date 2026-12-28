import type { MetadataRoute } from "next";

/**
 * Lets a phone or computer put aSigner on its home screen, where it opens without the browser's
 * bars. Every page has the header, so none needs the browser's back button to be left. The pages
 * do not ask for the edges of the screen (`viewport-fit`), so the phone keeps them clear of a
 * notch and of the bar at the bottom.
 *
 * The icons are the header's mark (app/icon.svg) in its light colours, since a home screen has
 * one for both themes. The maskable one fills its square: the phone cuts out its own shape.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    start_url: "/",
    scope: "/",
    name: "aSigner",
    short_name: "aSigner",
    description: "Learn Singapore Sign Language with live camera feedback",
    lang: "en",
    display: "standalone",
    // While it opens; then the page's own colours (app/layout.tsx).
    background_color: "#f6f6f8",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
