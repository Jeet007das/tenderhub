"""The chart, table and stat-tile specs the chat draws: validated and capped, whoever wrote them."""

import pytest
from tenderhub_common import ui_resources as ui


def chart(**extra):
    return {
        "kind": "chart",
        "type": "bar",
        "title": "  Tenders \n by state ",
        "x": {"key": "state"},
        "series": [{"key": "count", "label": "Tenders", "unit": "count"}],
        "rows": [{"state": "MH", "count": "1,200"}, {"state": "KA", "count": 80}, {"state": "", "count": 5}],
    } | extra


def test_a_chart_spec_is_cleaned():
    spec = ui.normalize_spec(chart(link="/analytics?months=12", junk="x"))
    assert spec["title"] == "Tenders by state" and spec["version"] == 1 and "junk" not in spec
    assert spec["rows"] == [{"state": "MH", "count": 1200.0}, {"state": "KA", "count": 80.0}]
    assert spec["link"] == "/analytics?months=12"
    for bad in ("https://evil.example", "//evil.example", "javascript:alert(1)", "/a b"):
        assert "link" not in ui.normalize_spec(chart(link=bad))


def test_specs_that_cant_be_drawn_say_why():
    with pytest.raises(ui.SpecError, match="unknown chart type 'sparkle'"):
        ui.normalize_spec(chart(type="sparkle"))
    with pytest.raises(ui.SpecError, match="simple key"):
        ui.normalize_spec(chart(x={"key": "state name"}))
    with pytest.raises(ui.SpecError, match="no rows"):
        ui.normalize_spec(chart(rows=[{"state": "MH", "count": "lots"}]))
    with pytest.raises(ui.SpecError, match="kind must be"):
        ui.normalize_spec({"kind": "video"})


def test_shares_fold_their_tail_into_other():
    rows = [{"d": f"D{i}", "n": i} for i in range(1, 21)]
    spec = ui.normalize_spec(
        chart(type="pie", x={"key": "d"}, series=[{"key": "n", "label": "N"}, {"key": "m"}], rows=rows)
    )
    assert len(spec["series"]) == 1 and len(spec["rows"]) == ui.MAX_SLICES
    assert spec["rows"][0] == {"d": "D20", "n": 20.0} and spec["rows"][-1] == {
        "d": "Other",
        "n": float(sum(range(1, 21 - (ui.MAX_SLICES - 1)))),  # the 13 smallest
    }


def test_tables_stats_and_resources():
    table = ui.normalize_spec(
        {
            "title": "Top",
            "columns": [{"key": "name", "label": "Name"}, {"key": "v", "label": "Value", "unit": "inr"}],
            "rows": [{"name": "A", "v": "₹2,40,00,000"}],
        }
    )
    assert table["kind"] == "table" and table["rows"] == [{"name": "A", "v": 24000000.0}]
    stats = ui.normalize_spec({"title": "Totals", "items": [{"label": "Open", "value": 836, "unit": "count"}]})
    assert stats["items"] == [{"label": "Open", "value": 836.0, "unit": "count"}]
    res = ui.resource(stats, slug="Totals Now!")
    assert res["uri"] == "ui://tenderhub/stats/totals-now" and res["text"] == "Totals — Open: 836"
    assert [ui.fmt(24000000, "inr"), ui.fmt(150000, "inr"), ui.fmt(950, "inr")] == ["₹2.4 crore", "₹1.5 lakh", "₹950"]
    assert [ui.fmt(12.5, "pct"), ui.fmt(1234.0), ui.fmt(3, "days")] == ["12.5%", "1,234", "3 days"]
    again = ui.from_resource(res["uri"], ui.UI_MIME, res)
    assert again is not None and again["spec"] == stats
    assert ui.from_resource("ui://other/x", ui.UI_MIME, res) is None
    assert ui.from_resource(res["uri"], "text/html", res) is None


def test_one_value_axis_and_few_scatter_groups():
    series = [{"key": "count", "label": "Tenders", "unit": "count"}, {"key": "value", "label": "Value", "unit": "inr"}]
    with pytest.raises(ui.SpecError, match="one value axis"):
        ui.normalize_spec(chart(type="composed", series=series, rows=[{"state": "MH", "count": 1, "value": 2}]))
    many = [{"key": f"s{i}", "label": f"S{i}"} for i in range(5)]
    spec = ui.normalize_spec(chart(type="scatter", x={"key": "x"}, series=many, rows=[{"x": 1, "s0": 2}]))
    assert len(spec["series"]) == 3
