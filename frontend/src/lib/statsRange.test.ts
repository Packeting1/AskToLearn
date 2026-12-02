import { describe, expect, it } from "vitest";

import {
  ALL_YEARS,
  draftOf,
  inRange,
  isWholeRange,
  rangeKey,
  rangeQuery,
  resolveRange,
  selectionLabel,
  setEdge,
} from "./statsRange";

const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];

describe("resolveRange", () => {
  it("全部年份不带任何参数", () => {
    expect(resolveRange(ALL_YEARS, years)).toEqual({});
    expect(isWholeRange({})).toBe(true);
    expect(rangeQuery({})).toBe("");
    expect(rangeKey({})).toBe("all");
  });

  it("近 N 年按这一科有卷的年份数，不按日历", () => {
    expect(resolveRange({ mode: "recent", count: 5 }, years)).toEqual({ since: 2022, until: 2026 });
    expect(resolveRange({ mode: "recent", count: 3 }, [2016, 2018, 2024])).toEqual({});
    expect(resolveRange({ mode: "recent", count: 2 }, [2016, 2018, 2024, 2020])).toEqual({ since: 2020, until: 2024 });
  });

  it("起止写反了会自动对调；覆盖全部年份的范围等同全部", () => {
    expect(resolveRange({ mode: "range", from: 2023, to: 2019 }, years)).toEqual({ since: 2019, until: 2023 });
    expect(resolveRange({ mode: "range", from: 2010, to: 2030 }, years)).toEqual({});
    expect(resolveRange({ mode: "range", from: 2016, to: 2020 }, years)).toEqual({ since: 2016, until: 2020 });
  });

  it("不知道这一科有哪些年时按全部", () => {
    expect(resolveRange({ mode: "recent", count: 5 }, [])).toEqual({});
  });
});

describe("请求参数与缓存 key", () => {
  it("只带有值的那一头", () => {
    expect(rangeQuery({ since: 2019, until: 2023 })).toBe("&since=2019&until=2023");
    expect(rangeQuery({ since: 2019 })).toBe("&since=2019");
    expect(rangeKey({ since: 2019, until: 2023 })).toBe("2019-2023");
    expect(rangeKey({ until: 2023 })).toBe("-2023");
  });

  it("inRange 两头都是闭区间", () => {
    expect(inRange(2019, { since: 2019, until: 2023 })).toBe(true);
    expect(inRange(2023, { since: 2019, until: 2023 })).toBe(true);
    expect(inRange(2018, { since: 2019, until: 2023 })).toBe(false);
    expect(inRange(2030, {})).toBe(true);
  });
});

describe("选择文案与面板", () => {
  it("文案", () => {
    expect(selectionLabel(ALL_YEARS)).toBe("全部年份");
    expect(selectionLabel({ mode: "recent", count: 5 })).toBe("近 5 年");
    expect(selectionLabel({ mode: "range", from: 2019, to: 2023 })).toBe("2019–2023");
    expect(selectionLabel({ mode: "range", from: 2021, to: 2021 })).toBe("2021 年");
  });

  it("点起点把终点顶开，点终点把起点顶开，始终 from ≤ to", () => {
    expect(setEdge({ from: 2019, to: 2021 }, "from", 2023)).toEqual({ from: 2023, to: 2023 });
    expect(setEdge({ from: 2019, to: 2021 }, "to", 2017)).toEqual({ from: 2017, to: 2017 });
    expect(setEdge({ from: 2019, to: 2021 }, "from", 2020)).toEqual({ from: 2020, to: 2021 });
    expect(setEdge({ from: 2019, to: 2021 }, "to", 2025)).toEqual({ from: 2019, to: 2025 });
  });

  it("面板初值沿用已选范围，没有就取最近 5 年", () => {
    expect(draftOf({ mode: "range", from: 2018, to: 2020 }, years)).toEqual({ from: 2018, to: 2020 });
    expect(draftOf(ALL_YEARS, years)).toEqual({ from: 2022, to: 2026 });
    expect(draftOf({ mode: "recent", count: 3 }, years)).toEqual({ from: 2024, to: 2026 });
  });
});
