"""Deterministic collection-search data and an independent in-memory result oracle."""

from datetime import date, timedelta
from functools import lru_cache
import hashlib
import json
import re
import unicodedata

VERSION = 5
OWN_ENTRIES = 10_000
FOREIGN_ENTRIES = 100_000
SERIES = {1: ("Maddrax fixture", "maddrax"), 2: ("John Sinclair fixture", "john-sinclair")}
# Further editions of series 2 with the numbering of John Sinclair (DI-043): the last number with a
# single novel. The first fifty issues contain novels that the main edition lacks.
EDITIONS = {"2": 749, "3": 448, "4": 218, "5": 140}
SHIFT = 50
DOUBLE_ISSUES = range(750, 825, 2)  # Second edition only: two novels and two numbers each.
HIDDEN_ID = 7001
AUTHORS = ("Anna Müller", "Béla Kühn", "Clara Beispiel", "David Zybell")
SORTS = ("issue_number", "series", "condition", "title", "author", "added")


@lru_cache(maxsize=16384)
def text_key(value):
    """Model the fixture's Unicode-CI comparisons without calling the database."""
    return "".join(c for c in unicodedata.normalize("NFKD", value.casefold())
                   if not unicodedata.combining(c))


def contains(value, pattern):
    pattern = text_key(pattern.strip())
    expression = "".join(".*" if c == "%" else "." if c == "_" else re.escape(c)
                         for c in pattern)
    return re.search(expression, text_key(value), re.DOTALL) is not None


def issues():
    result = []
    for identifier in range(1, 7001):
        series_id = 1 if identifier <= 3500 else 2
        number = (identifier - 1) % 3500 + 1
        name, slug = SERIES[series_id]
        prefix = "Über den Cafébergen" if identifier % 11 == 0 else "Abenteuer"
        title = f"{prefix} {number:04d}"
        if identifier == 42:
            title = "Seltene Äonen 0042"
        authors = [AUTHORS[identifier % len(AUTHORS)]]
        if identifier % 7 == 0:
            authors.append(AUTHORS[(identifier + 1) % len(AUTHORS)])
        result.append(dict(issue_id=identifier, issue_number=number, number_end=None, title=title,
                           series_id=series_id, series_name=name, series_slug=slug,
                           authors=authors, edition="1", novels=[identifier]))
    return result + further_issues(result[3500:])


def further_issues(main):
    """Reprints of the main edition of series 2, whose issues are in order of their numbers."""
    additional = [dict(main[0], title=f"Zusatzroman {number:02d}", authors=[AUTHORS[number % len(AUTHORS)]],
                       novels=[HIDDEN_ID + number]) for number in range(1, SHIFT + 1)]
    novels = additional + main
    result = []
    for edition, last_number in EDITIONS.items():
        contents = [(number, None, [novels[number - 1]]) for number in range(1, last_number + 1)]
        if edition == "2":
            contents += [(number, number + 1, [novels[number - 1], novels[number]]) for number in DOUBLE_ISSUES]
        for number, number_end, parts in contents:
            result.append(dict(parts[0], issue_id=HIDDEN_ID + 1 + len(result), issue_number=number,
                               number_end=number_end, title=" / ".join(part["title"] for part in parts),
                               authors=sorted({name for part in parts for name in part["authors"]}),
                               edition=edition, novels=[novel for part in parts for novel in part["novels"]]))
    return result


def entries(catalogue):
    result = []
    second_edition = {issue["novels"][0]: issue for issue in catalogue
                      if issue["edition"] == "2" and issue["number_end"] is None}
    # Interleave series, leaving 1,000 unrecorded issues in each for missing searches.
    for index in range(5000):
        issue = catalogue[index // 2 + (3500 if index % 2 else 0)]
        copies = 1 if index < 1000 else 2 if index < 4000 else 3
        for copy in range(1, copies + 1):
            identifier = len(result) + 1
            # The second copy is a reprint where one exists.
            reprint = second_edition.get(issue["issue_id"]) if copy == 2 else None
            status = ("owned", "duplicate", "wanted")[index % 3]
            condition = None if status == "wanted" and index % 2 else f"Z{index % 5}"
            created = date(2025, 1, 1) + timedelta(days=index % 365)
            result.append({**(reprint or issue), "id": identifier, "copy_number": 1 if reprint else copy,
                           "edition_specified": True, "condition_grade": condition,
                           "status": status, "notes": "Fixture note " + "x" * (index % 160),
                           "created_at": f"{created.isoformat()}T12:00:00"})
    assert len(result) == OWN_ENTRIES
    return result


def scenarios():
    cases = [("all", {}), ("full-page", {"per_page": 100})]
    cases += [(f"series-{slug}", {"series_slug": slug}) for _, slug in SERIES.values()]
    cases += [(f"status-{s}", {"status": s}) for s in ("owned", "duplicate", "wanted")]
    cases += [(f"condition-Z{i}", {"condition": f"Z{i}"}) for i in range(5)]
    cases += [("issue-number", {"issue_number": 42}), ("issue-id", {"issue_id": 42}),
              ("condition-range", {"condition_min": "Z1", "condition_max": "Z3"})]
    for field, values in (("title", ("Abenteuer", "Seltene", "does-not-exist", "cafe")),
                          ("author", ("muller", "Zybell", "does-not-exist", "Kühn")),
                          ("q", ("Abenteuer", "Zybell", "does-not-exist"))):
        cases += [(f"{field}-{i}", {field: value}) for i, value in enumerate(values)]
    cases += [(f"sort-{field}-{direction}", {"sort": field, "sort_dir": direction})
              for field in SORTS for direction in ("asc", "desc")]
    cases += [("combined-status", {"series_slug": "maddrax", "status": "owned", "condition": "Z1"}),
              ("combined-title", {"series_slug": "john-sinclair", "title": "Abenteuer"}),
              ("combined-author", {"series_slug": "maddrax", "author": "muller"}),
              ("combined-grade", {"author": "Kühn", "condition": "Z2"}),
              ("search-sort-author", {"q": "Abenteuer", "sort": "author"})]
    for page in (2, 100, 200, 201):
        cases.append((f"page-{page}", {"page": page}))
    cases += [("author-last-page", {"sort": "author", "page": 200}),
              ("page-size-cap", {"per_page": 500}),
              ("page-normalization", {"page": 0, "per_page": 0}),
              ("offset-cap", {"page": 4_294_967_295, "per_page": 100})]
    for slug in ("maddrax", "john-sinclair"):
        cases.append((f"missing-{slug}", {"series_slug": slug, "status": "missing"}))
    cases += [("missing-title", {"series_slug": "maddrax", "status": "missing", "title": "cafe"}),
              ("missing-author", {"series_slug": "maddrax", "status": "missing", "author": "muller"})]
    cases += [(f"missing-sort-{field}-{direction}",
               {"series_slug": "maddrax", "status": "missing", "sort": field, "sort_dir": direction})
              for field in ("issue_number", "series", "title", "author")
              for direction in ("asc", "desc")]
    cases += [("edition-2", {"series_slug": "john-sinclair", "edition": 2}),
              ("missing-edition-2", {"series_slug": "john-sinclair", "status": "missing", "edition": 2})]
    return [(name, {str(k): str(v) for k, v in params.items()}) for name, params in cases]


def expected(catalogue, collection, params):
    missing = params.get("status") == "missing"
    edition = params.get("edition")
    if missing:
        # A chosen edition needs its own copy, otherwise the novels in any edition are enough.
        field = "novels" if edition is None else "issue_id"
        def parts(row):
            return set(row["novels"]) if field == "novels" else {row["issue_id"]}
        owned = {part for row in collection for part in parts(row)}
        rows = [{**issue, "id": 0, "copy_number": None, "edition_specified": edition is not None,
                 "condition_grade": None, "status": "missing", "notes": None, "created_at": None}
                for issue in catalogue if issue["edition"] == (edition or "1") and not parts(issue) <= owned]
    else:
        rows = [row for row in collection if edition in (None, row["edition"])]
    for field in ("series_slug", "status", "condition_grade", "issue_number", "issue_id"):
        param = "condition" if field == "condition_grade" else field
        if param in params:
            rows = [row for row in rows if str(row[field]) == params[param]]
    if "condition_min" in params and "condition_max" in params:
        rows = [r for r in rows if r["condition_grade"] is not None
                and params["condition_min"] <= r["condition_grade"] <= params["condition_max"]]
    for field in ("title", "author", "q"):
        if field in params and params[field].strip():
            def matches(row):
                values = ([row["title"]] if field == "title" else row["authors"] if field == "author"
                          else [row["title"], *row["authors"]])
                return any(contains(value, params[field]) for value in values)
            rows = [row for row in rows if matches(row)]
    total = len(rows)
    rows.sort(key=lambda r: (text_key(r["series_name"]), r["issue_number"],
                             r["issue_id"] if missing else r["id"]))
    field = params.get("sort", "issue_number")
    def sort_value(row):
        if field == "series":
            return text_key(row["series_name"])
        if field == "condition":
            return 0 if row["condition_grade"] is None else int(row["condition_grade"][1]) + 1
        if field == "author":
            return min(map(text_key, row["authors"]), default="")
        if field == "added":
            return row["created_at"]
        return text_key(row[field]) if field == "title" else row[field]
    rows.sort(key=sort_value, reverse=params.get("sort_dir") == "desc")
    page = max(1, int(params.get("page", 1)))
    per_page = min(100, max(1, int(params.get("per_page", 50))))
    offset = min(1_000_000, (page - 1) * per_page)
    fields = ("id", "issue_id", "issue_number", "title", "series_id", "series_name", "series_slug",
              "copy_number", "edition_specified", "condition_grade", "status", "notes", "created_at")
    return dict(page=page, per_page=per_page, total=total,
                data=[{key: row[key] for key in fields} for row in rows[offset:offset + per_page]])


def validate_response(payload, reference):
    if not isinstance(payload, dict):
        raise ValueError("Response must be an object")
    for field in ("page", "per_page", "total"):
        if type(payload.get(field)) is not int or payload[field] != reference[field]:
            raise ValueError(f"Incorrect {field}")
    actual = payload.get("data")
    if not isinstance(actual, list) or len(actual) != len(reference["data"]):
        raise ValueError("Incorrect result length")
    for row, expected_row in zip(actual, reference["data"]):
        if not isinstance(row, dict) or any(row.get(k) != v or k not in row or type(row[k]) is not type(v)
                                           for k, v in expected_row.items()):
            raise ValueError("Incorrect entry, order, ownership or metadata")


def manifest(catalogue, collection):
    value = dict(version=VERSION, own_entries=len(collection), foreign_entries=FOREIGN_ENTRIES,
                 catalogue=catalogue, entries=collection, scenarios=scenarios())
    digest = hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return dict(version=VERSION, seed=0, catalogue_issues=len(catalogue),
                own_entries=len(collection), foreign_entries=FOREIGN_ENTRIES,
                scenarios=len(scenarios()), sha256=digest)


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, int):
        return str(value)
    return "CONVERT(0x" + str(value).encode("utf-8").hex() + " USING utf8mb4)"


def insert_batches(table, columns, rows, batch_size=500):
    batch = []
    for row in rows:
        batch.append("(" + ",".join(map(literal, row)) + ")")
        if len(batch) == batch_size:
            yield f"INSERT INTO {table} ({','.join(columns)}) VALUES " + ",".join(batch) + ";"
            batch = []
    if batch:
        yield f"INSERT INTO {table} ({','.join(columns)}) VALUES " + ",".join(batch) + ";"


def fixture_sql(catalogue, collection):
    yield "START TRANSACTION;"
    yield from insert_batches("series", ("id", "name", "slug", "active", "total_issues"),
                              [(i, name, slug, 1, 3500) for i, (name, slug) in SERIES.items()]
                              + [(3, "Hidden fixture", "hidden-fixture", 0, 1)])
    # The database creates the main edition of every series, but its ID is not fixed.
    yield "UPDATE editions SET id = series_id + 100;"
    yield from insert_batches("editions", ("id", "series_id", "edition_key", "name", "sort_order", "active"),
                              ((200 + int(key), 2, key, f"{key}. Auflage", int(key), 1) for key in EDITIONS))
    issues = [*catalogue, dict(issue_id=HIDDEN_ID, series_id=3, issue_number=1, number_end=None,
                               title="Hidden issue", edition="1", novels=[HIDDEN_ID])]
    yield from insert_batches("issues", ("id", "series_id", "edition_id", "issue_number", "issue_number_end",
                                         "title", "published_at"),
                              ((i["issue_id"], i["series_id"],
                                i["series_id"] + 100 if i["edition"] == "1" else 200 + int(i["edition"]),
                                i["issue_number"], i["number_end"], i["title"],
                                "2025-01-01" if i["edition"] == "1" else None) for i in issues))
    novels = {i["novels"][0]: i["title"] for i in issues if i["number_end"] is None}
    yield from insert_batches("novels", ("id", "title"), novels.items())
    yield from insert_batches("issue_novels", ("issue_id", "position", "novel_id"),
                              ((i["issue_id"], position, novel) for i in issues
                               for position, novel in enumerate(i["novels"], 1)))
    yield from insert_batches("persons", ("id", "name"),
                              list(enumerate(AUTHORS, 1)) + [(5, "Cover Artist Only")])
    people = {name: i for i, name in enumerate(AUTHORS, 1)}
    yield from insert_batches("issue_persons", ("issue_id", "person_id", "role"),
                              ((i["issue_id"], people[name], "author") for i in catalogue for name in i["authors"]))
    yield from insert_batches("issue_persons", ("issue_id", "person_id", "role"),
                              ((i["issue_id"], 5, "cover_artist") for i in catalogue))
    columns = ("id", "user_id", "issue_id", "copy_number", "edition_specified", "condition_grade", "status", "notes", "created_at")
    yield from insert_batches("collection_entries", columns,
                              ((r["id"], 1, r["issue_id"], r["copy_number"], int(r["edition_specified"]),
                                r["condition_grade"], r["status"], r["notes"], r["created_at"].replace("T", " "))
                               for r in collection))
    yield "COMMIT;"


def foreign_sql():
    yield "START TRANSACTION;"
    yield from insert_batches("users", ("id", "email", "display_name", "email_verified"),
                              ((i + 2, f"foreign-{i}@example.test", f"Foreign {i}", 1) for i in range(100)))
    yield from insert_batches("collection_entries", ("user_id", "issue_id", "copy_number", "condition_grade", "status"),
                              ((user + 2, (number + user * 61) % 7000 + 1, 1,
                                None if number % 3 == 2 else f"Z{number % 5}",
                                ("owned", "duplicate", "wanted")[number % 3])
                               for user in range(100) for number in range(1000)))
    yield "COMMIT;"
