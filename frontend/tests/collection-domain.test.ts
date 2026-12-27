import { describe, expect, it } from 'vitest';
import {
	CONDITION_DEFINITIONS,
	CONDITION_GRADES,
	getConditionDefinition,
	isConditionGrade
} from '#lib/collection/conditions.js';
import {
	buildSeriesGridItems,
	COLLECTION_STATUS_PRESENTATION,
	effectiveCollectionEntry
} from '#lib/collection/series-grid.js';
import type { CollectionEntry } from '#lib/api/collection.js';
import type { Issue } from '#lib/api/series.js';
import {
	MAX_COLLECTION_NOTE_LENGTH,
	countCollectionNoteCharacters,
	limitCollectionNote
} from '#lib/collection/notes.js';
import {
	changedEntryEdition,
	editionLabel,
	editionOptionLabel,
	editionOptions,
	entriesForNovels,
	initialEditionChoice,
	issueNumberLabel,
	newEntryEdition
} from '#lib/collection/editions.js';
import {
	firstDragons,
	firstSkulls,
	secondDouble,
	secondSkulls,
	sinclairEntry,
	thirdMurderer,
	thirdSkulls
} from './fixtures/editions';
import { entry as onlyEditionEntry, issue as onlyEditionIssue } from './fixtures/offline';

function issue(id: number, issueNumber: number): Issue {
	return {
		id,
		series_id: 1,
		issue_number: issueNumber,
		title: `Heft ${issueNumber}`,
		authors: [],
		published_at: null,
		part_number: null,
		part_total: null,
		cycle: null,
		cover_artists: [],
		keywords: [],
		notes: [],
		cover_url: null,
		cover_local_path: null,
		source_wiki_url: null
	};
}

function entry(id: number, issueId: number, status: CollectionEntry['status']): CollectionEntry {
	return {
		id,
		issue_id: issueId,
		issue_number: issueId,
		title: `Heft ${issueId}`,
		series_id: 1,
		series_name: 'Maddrax',
		series_slug: 'maddrax',
		cover_url: null,
		cover_local_path: null,
		copy_number: 1,
		condition_grade: 'Z2',
		status,
		notes: null,
		created_at: null,
		updated_at: null
	};
}

describe('condition scale', () => {
	it('defines exactly the authoritative Z0 through Z4 scale', () => {
		expect(CONDITION_GRADES).toEqual(['Z0', 'Z1', 'Z2', 'Z3', 'Z4']);
		expect(CONDITION_DEFINITIONS.map(({ value }) => value)).toEqual(CONDITION_GRADES);
		expect(CONDITION_DEFINITIONS).toHaveLength(5);
	});

	it('contains the distinguishing details from the collector definition', () => {
		expect(getConditionDefinition('Z0')?.description).toContain('Innenseiten noch weiß');
		expect(getConditionDefinition('Z1')?.description).toContain('ohne Risse');
		expect(getConditionDefinition('Z2')?.description).toContain('kleinen Rissen am Rand');
		expect(getConditionDefinition('Z3')?.description).toContain(
			'keine losen oder fehlenden Seiten'
		);
		expect(getConditionDefinition('Z4')?.description).toContain('lose oder fehlende Seiten');
	});

	it('accepts only exact condition values and handles absent definitions', () => {
		for (const grade of CONDITION_GRADES) expect(isConditionGrade(grade)).toBe(true);
		for (const invalid of ['Z5', 'z0', '', null, 2]) expect(isConditionGrade(invalid)).toBe(false);
		expect(getConditionDefinition(null)).toBeUndefined();
		expect(getConditionDefinition(undefined)).toBeUndefined();
	});
});

describe('collection notes', () => {
	it('counts Unicode code points consistently with the backend', () => {
		expect(countCollectionNoteCharacters('Grüße 📚')).toBe(7);
		expect(countCollectionNoteCharacters('📚'.repeat(MAX_COLLECTION_NOTE_LENGTH))).toBe(10_000);
	});

	it('limits oversized notes without splitting surrogate pairs', () => {
		const limited = limitCollectionNote('📚'.repeat(MAX_COLLECTION_NOTE_LENGTH + 1));

		expect(countCollectionNoteCharacters(limited)).toBe(MAX_COLLECTION_NOTE_LENGTH);
		expect(limited.endsWith('📚')).toBe(true);
	});
});

describe('edition labels', () => {
	it('names a certain edition and explains an uncertain one', () => {
		const specified = sinclairEntry(1, secondSkulls);
		const unspecified = { ...specified, edition_specified: false };

		expect(editionLabel(specified, 'owned')).toBe('2. Auflage');
		expect(editionLabel(unspecified, 'owned')).toBe('Auflage unbekannt');
		expect(editionLabel(unspecified, 'duplicate')).toBe('Auflage unbekannt');
		expect(editionLabel(unspecified, 'wanted')).toBe('Jede Auflage');
	});

	it('stays silent when the edition says nothing', () => {
		expect(editionLabel(onlyEditionEntry, 'owned')).toBeNull();
		expect(editionLabel({ edition: null, edition_specified: null }, 'owned')).toBeNull();
		expect(editionLabel({}, 'owned')).toBeNull();
		expect(editionLabel(sinclairEntry(1, firstSkulls), 'missing')).toBeNull();
	});

	it('describes every option with its name, issue number and identifying feature', () => {
		expect(editionOptions(firstSkulls, null).map(editionOptionLabel)).toEqual([
			'1. Auflage, Band 58',
			'2. Auflage, Band 12, grüner Rand',
			'3. Auflage, Band 7'
		]);
		expect(editionOptions(firstDragons, null).map(editionOptionLabel)).toEqual([
			'1. Auflage, Band 59',
			'2. Auflage, Band 13/14, grüner Rand'
		]);
	});

	it('writes the numbers of issues that carry several', () => {
		expect(issueNumberLabel({ issue_number: 7 })).toBe('7');
		expect(issueNumberLabel({ issue_number: 7, issue_number_end: null })).toBe('7');
		expect(issueNumberLabel({ issue_number: 750, issue_number_end: 751 })).toBe('750/751');
		expect(issueNumberLabel({ issue_number: 1, issue_number_end: 3 })).toBe('1–3');
	});
});

describe('choice of the edition', () => {
	const ids = (options: { issue_id: number }[]) => options.map(({ issue_id }) => issue_id);

	it('offers nothing in a series with one edition or without editions in the catalogue', () => {
		expect(editionOptions(onlyEditionIssue, null)).toEqual([]);
		expect(editionOptions(onlyEditionIssue, onlyEditionEntry)).toEqual([]);
		expect(editionOptions(issue(1, 1), null)).toEqual([]);
		expect(newEntryEdition(onlyEditionIssue, 'any')).toEqual({ issue_id: onlyEditionIssue.id });
	});

	it('also offers novels that only later editions contain', () => {
		expect(ids(editionOptions(thirdMurderer, null))).toEqual([secondDouble.id, thirdMurderer.id]);
	});

	it('offers an entry only issues with one of its own novels', () => {
		const dragons = sinclairEntry(1, firstDragons);

		expect(ids(editionOptions(secondDouble, dragons))).toEqual([firstDragons.id, secondDouble.id]);
	});

	it('keeps the issue of an entry selectable after its edition was deactivated', () => {
		const deactivated = { ...firstSkulls, editions: firstSkulls.editions!.slice(0, 2) };
		const entry = sinclairEntry(1, thirdSkulls);

		const options = editionOptions(deactivated, entry);

		expect(ids(options)).toEqual([firstSkulls.id, secondSkulls.id, thirdSkulls.id]);
		expect(options[2]).toMatchObject({ issue_number: 7, novel_ids: [1] });
	});

	it('starts a copy with the opened issue and a wish with any edition', () => {
		expect(initialEditionChoice(secondSkulls, null, 'owned')).toBe(secondSkulls.id);
		expect(initialEditionChoice(secondSkulls, null, 'duplicate')).toBe(secondSkulls.id);
		expect(initialEditionChoice(secondSkulls, null, 'wanted')).toBe('any');
		expect(newEntryEdition(secondSkulls, 'any')).toEqual({
			issue_id: secondSkulls.id,
			edition_specified: false
		});
		expect(newEntryEdition(secondSkulls, thirdSkulls.id)).toEqual({
			issue_id: thirdSkulls.id,
			edition_specified: true
		});
	});

	it('sends the edition of an existing entry only when it changes', () => {
		const known = sinclairEntry(1, secondSkulls);
		const unknown = sinclairEntry(2, firstSkulls, { edition_specified: false });

		expect(changedEntryEdition(firstSkulls, known, secondSkulls.id)).toEqual({});
		expect(changedEntryEdition(firstSkulls, unknown, 'any')).toEqual({});
		expect(changedEntryEdition(firstSkulls, known, 'any')).toEqual({ edition_specified: false });
		expect(changedEntryEdition(firstSkulls, unknown, firstSkulls.id)).toEqual({
			issue_id: firstSkulls.id,
			edition_specified: true
		});
	});

	it('finds the entries of all editions, including those stored without novels', () => {
		const entries = [
			sinclairEntry(1, firstSkulls, { novels: undefined }),
			sinclairEntry(2, thirdSkulls),
			sinclairEntry(3, firstDragons)
		];

		expect(entriesForNovels(entries, firstSkulls).map(({ id }) => id)).toEqual([1, 2]);
		expect(entriesForNovels(entries, secondDouble).map(({ id }) => id)).toEqual([3]);
	});
});

describe('series grid domain', () => {
	it('uses duplicate, owned, wanted, missing as deterministic priority', () => {
		const copies = [
			entry(4, 10, 'missing'),
			entry(3, 10, 'wanted'),
			entry(2, 10, 'owned'),
			entry(1, 10, 'duplicate')
		];

		expect(effectiveCollectionEntry(copies)?.id).toBe(1);
		expect(
			effectiveCollectionEntry(copies.filter(({ status }) => status !== 'duplicate'))?.id
		).toBe(2);
		expect(
			effectiveCollectionEntry(
				copies.filter(({ status }) => status !== 'duplicate' && status !== 'owned')
			)?.id
		).toBe(3);
		expect(effectiveCollectionEntry([copies[0]])).toBeNull();
	});

	it('uses the lower entry id to break equal-status ties without mutating input', () => {
		const copies = [entry(9, 10, 'owned'), entry(2, 10, 'owned')];

		expect(effectiveCollectionEntry(copies)?.id).toBe(2);
		expect(copies.map(({ id }) => id)).toEqual([9, 2]);
	});

	it('sorts issues numerically and maps all four visual states', () => {
		const issues = [issue(30, 3), issue(10, 1), issue(20, 2), issue(40, 4)];
		const entries = [entry(1, 10, 'owned'), entry(2, 20, 'duplicate'), entry(3, 30, 'wanted')];

		const result = buildSeriesGridItems(issues, entries);

		expect(result.map(({ issue: item }) => item.issue_number)).toEqual([1, 2, 3, 4]);
		expect(result.map(({ status }) => status)).toEqual(['owned', 'duplicate', 'wanted', 'missing']);
		expect(issues.map(({ issue_number }) => issue_number)).toEqual([3, 1, 2, 4]);
	});

	it('groups multiple entries for one issue before applying status priority', () => {
		const result = buildSeriesGridItems(
			[issue(10, 1)],
			[entry(1, 10, 'owned'), entry(2, 10, 'duplicate')]
		);

		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ status: 'duplicate', entry: { id: 2 } });
	});

	it('shows an entry of another edition at every issue with one of its novels', () => {
		const other = sinclairEntry(1, thirdSkulls, { status: 'wanted' });
		const double = sinclairEntry(2, secondDouble);

		const result = buildSeriesGridItems([firstSkulls, firstDragons], [other, double]);

		expect(result.map(({ status, entry: shown }) => [status, shown?.id])).toEqual([
			['wanted', 1],
			['owned', 2]
		]);
	});

	it('uses the issue id to order equal issue numbers deterministically', () => {
		const result = buildSeriesGridItems([issue(20, 1), issue(10, 1)], []);

		expect(result.map(({ issue: item }) => item.id)).toEqual([10, 20]);
	});

	it('defines a distinct label and abbreviation for every state', () => {
		expect(COLLECTION_STATUS_PRESENTATION).toEqual({
			owned: { label: 'Vorhanden', abbreviation: 'V' },
			duplicate: { label: 'Doppelt/Tauschbar', abbreviation: 'D' },
			wanted: { label: 'Gesucht', abbreviation: 'G' },
			missing: { label: 'Fehlend', abbreviation: 'F' }
		});
	});
});
