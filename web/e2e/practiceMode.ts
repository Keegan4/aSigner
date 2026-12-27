declare global {
  interface Window {
    /** Set before the page loads to have attempts scored by the server (`realPractice` in test.ts). */
    e2eRealPractice?: boolean;
  }
}

/** Takes the place of src/lib/practiceMode.ts in the browser tests (see next.config.ts). */
export const MOCK_PRACTICE = typeof window === "undefined" || !window.e2eRealPractice;
