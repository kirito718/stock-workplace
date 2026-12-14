import { defineEventHandler } from 'h3';
import { studyDisclosures } from '../../../../../research/event-study.mjs';
import fixture from '../../../../../research/fixtures/disclosure-timing.json' with { type: 'json' };

// Fixed server-owned fixture. No user data, upstream request, or writable operation.
const report = studyDisclosures(fixture);
export default defineEventHandler(() => report);
