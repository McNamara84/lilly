const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Parse a timestamp from the API. The backend sends most of them in UTC without an offset
 * (`local-date-time` in the OpenAPI contract), which `new Date()` would read as local time.
 * Not meant for calendar dates such as `published_at`.
 */
export function parseApiTimestamp(value: string): Date {
	return new Date(HAS_TIME_ZONE.test(value) ? value : `${value}Z`);
}
