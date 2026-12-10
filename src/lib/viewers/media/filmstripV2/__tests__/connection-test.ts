import { isConstrainedConnection } from '../connection';

describe('lib/viewers/media/filmstripV2/connection', () => {
    describe('isConstrainedConnection()', () => {
        test.each`
            connection                      | expected
            ${undefined}                    | ${false}
            ${{ effectiveType: '4g' }}      | ${false}
            ${{ effectiveType: '3g' }}      | ${true}
            ${{ effectiveType: 'slow-2g' }} | ${true}
            ${{ saveData: true }}           | ${true}
        `('should return $expected for $connection', ({ connection, expected }) => {
            expect(isConstrainedConnection(connection)).toBe(expected);
        });
    });
});
