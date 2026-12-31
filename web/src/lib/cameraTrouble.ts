/**
 * Why there is no picture, in words that say what to do, and whether the browser was told not to give one, or only the
 * connection was `lost`, which comes back by itself.
 */
export type CameraTrouble = { text: string; refused?: boolean; lost?: boolean };

export const KEEPS_STOPPING: CameraTrouble = {
  text: "The camera keeps stopping. Check its cable, and close other programs that use it. Then try again.",
};

/** The server answers, and the hand tracker still does not come, as where models of Google's are blocked. */
export const NOT_COMING: CameraTrouble = {
  text: "The hand tracker could not be downloaded. Try again, or on another connection.",
};

// How CameraTracker.tsx begins what it says; a unit test looks there for each of them.
export const DENIED = "Camera permission was denied.";
export const NONE_FOUND = "No camera was found on this device.";
export const NOT_STARTED = "Could not start tracking: ";
/** Said of a tracker that did run. Camera.tsx starts it again. */
export const STOPPED = "Tracking has stopped: ";
export const NOT_ALLOWED_HERE = "This browser does not allow camera access on this page.";

/**
 * Puts what CameraTracker says into plain words: it asks for a reload, which would lose what the page holds, or gives
 * the browser's own words, which are for programmers. `said` is all of the text it shows.
 */
export function cameraTrouble(said: string): CameraTrouble {
  if (said.includes(DENIED))
    return {
      text:
        "The camera is not allowed for this site. Allow it in the browser's settings for the site, often behind the icon " +
        "beside the address, and try again. A phone may also ask for it in its own settings.",
      refused: true,
    };
  if (said.includes(NONE_FOUND)) return { text: "No camera was found. Connect it or switch it on, and try again." };
  if (said.includes(NOT_ALLOWED_HERE))
    return {
      text: "This browser does not give this page a camera. If another app opened the page, open it in Safari or Chrome instead.",
      refused: true,
    };
  const reason = said.split(NOT_STARTED)[1]?.trim() ?? "";
  // The names that Chromium, Firefox and Safari have for a download that failed. "[object Event]" is a script's.
  if (/fetch|network|load failed|object event/i.test(reason))
    return {
      text: "The hand tracker could not be downloaded. Check your connection. The download starts again by itself once that is back.",
      lost: true,
    };
  // The same for a camera that is there and gives no picture.
  if (/source|device|in use|videoinput|hardware|i\/o/i.test(reason))
    return {
      text: "The camera could not be started. A call, another program or another tab may be using it. Close that and try again.",
    };
  return { text: `The camera view could not be started${reason && ` (${reason})`}. Try again, or use another browser.` };
}
