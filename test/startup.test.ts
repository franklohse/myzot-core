import { assert } from "chai";
import { config } from "../package.json";
import { getItemSortTieBreakKey } from "../src/modules/itemListGrouping";

describe("startup", function () {
  it("should have plugin instance defined", function () {
    assert.isNotEmpty(Zotero[config.addonInstance]);
  });

  it("should distinguish equal parent titles by a stable secondary key", function () {
    const firstParent = {
      id: 10,
      itemTypeID: 1,
      getDisplayTitle: () => "Grundgesetz",
      getCreators: () => [{ lastName: "Sachs" }],
      getField: (field: string) => (field === "title" ? "Grundgesetz" : ""),
    } as unknown as Zotero.Item;

    const secondParent = {
      id: 11,
      itemTypeID: 1,
      getDisplayTitle: () => "Grundgesetz",
      getCreators: () => [{ lastName: "Dürig" }],
      getField: (field: string) => (field === "title" ? "Grundgesetz" : ""),
    } as unknown as Zotero.Item;

    assert.notEqual(
      getItemSortTieBreakKey(firstParent),
      getItemSortTieBreakKey(secondParent),
    );
  });
});
