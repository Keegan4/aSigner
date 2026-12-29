import { describe, expect, it } from "vitest";

import { askedFor, pickAsked } from "./training";

describe("what a link asks for", () => {
  it("is nothing in particular without signs", () => {
    for (const search of ["", "?signs=", "?signs=,%20,", "?takes=10"]) expect(askedFor(search)).toBeNull();
  });

  it("takes names however they were typed, and each once", () => {
    expect(askedFor("?signs=good,thank%20you, Thank-You,_idle,no+sign")?.signs).toEqual(["GOOD", "THANK-YOU", "NO-SIGN"]);
  });

  it("is 25 takes of each unless it gives a number that makes sense", () => {
    expect(askedFor("?signs=A&takes=10")?.takes).toBe(10);
    for (const takes of ["", "0", "-3", "2.5", "many", "1000"]) expect(askedFor(`?signs=A&takes=${takes}`)?.takes).toBe(25);
  });

  it("is looked up in the signs there are", () => {
    const all = ["A", "NO", "_idle", "THANK-YOU"].map((label) => ({ label }));
    const { found, unknown } = pickAsked({ signs: ["NO-SIGN", "HELLO", "NO"], takes: 10 }, all);
    expect(found.map((s) => s.label)).toEqual(["_idle", "NO"]);
    expect(unknown).toEqual(["HELLO"]);
  });
});
