import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/** Says of each part whether it passed, failed or could not be tried, and why. */
export default class Plain implements Reporter {
  private readonly count = { passed: 0, failed: 0, "not tried": 0 };

  onTestEnd(test: TestCase, result: TestResult) {
    const outcome = { passed: "passed", skipped: "not tried" }[result.status as string] ?? "failed";
    this.count[outcome as keyof typeof this.count]++;
    const why = outcome === "not tried" ? test.annotations.find((a) => a.type === "skip")?.description : undefined;
    console.log(`${outcome.padEnd(9)}  ${test.parent.project()!.name}: ${test.title}${why ? ` (${why})` : ""}`);
    for (const { message, stack } of outcome === "failed" ? result.errors : []) console.log(stack ?? message);
    if (outcome === "failed") console.log("The page as it was: page.png in its folder under test-results/\n");
  }

  onError({ message }: { message?: string }) {
    console.log(message);
  }

  onEnd({ duration }: FullResult) {
    const { passed, failed } = this.count;
    console.log(`\n${passed} passed, ${failed} failed, ${this.count["not tried"]} not tried, ${Math.round(duration / 1000)} s`);
  }
}
