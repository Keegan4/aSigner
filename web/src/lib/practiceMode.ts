/**
 * Set NEXT_PUBLIC_MOCK_PRACTICE=1 to try the practice screens without the
 * server or a sign model. Mock results are made up and nothing is stored.
 *
 * Fixed when the app is built. Only the build for the browser tests can choose
 * at run time, because it has e2e/practiceMode.ts in place of this file.
 */
export const MOCK_PRACTICE = process.env.NEXT_PUBLIC_MOCK_PRACTICE === "1";
