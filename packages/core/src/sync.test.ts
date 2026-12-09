import { describe, expect, it } from "vitest";
import { peopleWhoAreMe } from "./sync";

describe("peopleWhoAreMe", () => {
  const people = [
    { id: "me@work.example", name: "Me at work", email: "me@work.example" },
    { id: "sanne@example.com", name: "Sanne", email: "sanne@example.com" },
    // A tool that hides the email: the person's id is the tool's own name for them.
    { id: "ado-user:live.com#me@home.example", name: "Me, a guest" },
  ];

  it("finds me by my ids, whatever their case or spaces, a hidden email's too", () => {
    expect(peopleWhoAreMe(people, [" Me@Work.example ", "ado-user:live.com#me@home.example"])).toEqual(["me@work.example", "ado-user:live.com#me@home.example"]);
  });

  it("leaves out someone the sync hasn't seen, and finds nobody without ids", () => {
    expect(peopleWhoAreMe(people, ["stranger@example.com"])).toEqual([]);
    expect(peopleWhoAreMe(people, [])).toEqual([]);
  });
});
