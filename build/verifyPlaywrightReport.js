const assert = require('node:assert/strict');
const report = require('../reports/playwright/results.json');

// Keep the baseline independent of discovery: a filtered or deleted spec isn't reported as skipped.
const minimumCases = {
    'archive-viewer.spec.ts': 1,
    'dash-settings.spec.ts': 20,
    'file-options.spec.ts': 4,
    'MP3Viewer.spec.ts': 4,
    'specs/document/controls.spec.ts': 5,
    'specs/document/converting-preload.spec.ts': 5,
    'specs/document/gallery.spec.ts': 7,
    'specs/document/presentation.spec.ts': 3,
    'specs/document/read-only-form-fields.spec.ts': 12,
    'specs/document/thumbnails.spec.ts': 5,
    'specs/sanity.spec.ts': 3,
    'specs/text-viewers.spec.ts': 4,
    'video360.spec.ts': 2,
};

function collectSpecs(suite) {
    return [...suite.specs, ...(suite.suites || []).flatMap(collectSpecs)];
}

assert.equal(report.errors.length, 0, 'Playwright reported errors outside the tests');
const specs = report.suites.flatMap(collectSpecs);
for (const spec of specs) {
    assert.ok(spec.tests.length, `No results for ${spec.title}`);
    for (const test of spec.tests) {
        assert.equal(test.expectedStatus, 'passed', `${spec.title} must be expected to pass`);
        assert.equal(test.status, 'expected', `${spec.title} did not pass cleanly`);
        assert.equal(test.results.at(-1)?.status, 'passed', `No passing result for ${spec.title}`);
    }
}

for (const [file, minimum] of Object.entries(minimumCases)) {
    const count = new Set(specs.filter(spec => spec.file === file).map(spec => spec.id)).size;
    assert.ok(count >= minimum, `${file}: expected at least ${minimum} distinct cases, found ${count}`);
}
