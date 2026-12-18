/** The clusters of kubectl's files (clusters.ts): an address as two places may write it. */
import { describe, expect, it } from "vitest";
import { sameAddress } from "./clusters";

describe("a context's address", () => {
  it("is the same with and without a slash at its end, and not otherwise", () => {
    expect(sameAddress("https://k8s.example.com:6443/", "https://k8s.example.com:6443")).toBe(true);
    expect(sameAddress("https://k8s.example.com:6443", "https://k8s.example.com")).toBe(false);
    expect(sameAddress("https://k8s.example.com", "https://k8s.example.org")).toBe(false);
  });
});
