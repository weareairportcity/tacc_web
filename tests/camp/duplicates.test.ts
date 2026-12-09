import { describe, expect, it } from "vitest";
import { findDuplicates, pairKey, type DuplicateRow } from "@/lib/camp/duplicates";

let n = 0;
const person = (full_name: string, o: Partial<DuplicateRow> = {}): DuplicateRow => ({
  id: `id-${++n}`,
  full_name,
  phone: `024${String(1000000 + n * 7919).slice(-7)}`,
  gender: "female",
  fellowship: "Rhema",
  status: "registered",
  price_pesewas: 30000,
  paid_pesewas: 0,
  created_at: `2026-12-0${(n % 8) + 1}T10:00:00Z`,
  room_type: "8 in a room with fan",
  room: null,
  ...o,
});

describe("findDuplicates", () => {
  it("groups the same phone, even written differently", () => {
    const a = person("Ama Boateng", { phone: "0244123456" });
    const b = person("Abena K", { phone: "+233244123456" });
    const [g] = findDuplicates([a, b, person("Someone Else")]);
    expect(g.reason).toBe("phone");
    expect(g.people.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("groups the same name in any order, ignoring accents and capitals", () => {
    const [g] = findDuplicates([person("Esi Mensah"), person("MENSAH  esi"), person("Esi Owusu")]);
    expect(g.reason).toBe("name");
    expect(g.people).toHaveLength(2);
  });

  it("groups a name with a middle name added, or one slip of spelling, for the same gender", () => {
    expect(findDuplicates([person("Esi Mensah"), person("Esi Ama Mensah")])[0].reason).toBe("similar");
    expect(findDuplicates([person("Nana Yaa Amoakohene"), person("Nana Yaa Amoakohene".replace("kohene", "kohane"))])[0].reason).toBe("similar");
  });

  it("does not mix up different people, or the same name in other genders when only close", () => {
    expect(findDuplicates([person("Esi Mensah"), person("Kofi Mensah", { gender: "male" })])).toEqual([]);
    expect(findDuplicates([person("Esi Mensah"), person("Esi Ama Mensah", { gender: "male" })])).toEqual([]);
    expect(findDuplicates([person("Ama Mensah"), person("Ama Owusu")])).toEqual([]);
  });

  it("puts three sign-ups of one person in one group, oldest first, and shows a close name as its own pair", () => {
    const a = person("Kojo Asante", { gender: "male", created_at: "2026-12-05T00:00:00Z" });
    const b = person("Kojo Asante", { gender: "male", created_at: "2026-12-01T00:00:00Z" });
    const c = person("Kojo Asante", { gender: "male", created_at: "2026-12-03T00:00:00Z" });
    const close = person("Kojo Kwabena Asante", { gender: "male" });
    const groups = findDuplicates([a, b, c, close, person("Ama Boateng", { phone: "0200000001" }), person("Ama B", { phone: "0200000001" })]);
    expect(groups.map((g) => [g.reason, g.people.length])).toEqual([["phone", 2], ["name", 3], ["similar", 2], ["similar", 2], ["similar", 2]]);
    expect(groups[1].people.map((p) => p.id)).toEqual([b.id, c.id, a.id]);
  });

  it("does not pair a short name with a much longer one", () => {
    expect(findDuplicates([person("Kwaku Boateng"), person("Boateng Kwaku Nhyira Ofori Sompa")])).toEqual([]);
  });

  it("leaves out a pair that was marked as different people", () => {
    const a = person("Kojo Asante");
    const b = person("Kojo Asante");
    expect(findDuplicates([a, b], new Set([pairKey(b.id, a.id)]))).toEqual([]);
  });
});
