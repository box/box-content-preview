/* eslint-disable no-unused-expressions */
import Timer from '../Timer';

describe('lib/Timer', () => {
    const tag = 'test';

    afterEach(() => {
        Timer.times = {};
    });

    describe('start()', () => {
        test("should create a new entry if one doesn't exist", () => {
            expect(Timer.get(tag)).not.toBeDefined();
            Timer.start(tag);
            expect(Timer.get(tag)).toBeDefined();
        });

        test('should do nothing if it has already been started', () => {
            jest.spyOn(global.performance, 'now');
            Timer.start(tag);
            Timer.start(tag);
            expect(global.performance.now).toBeCalledTimes(1);
        });

        test('should set time.start to current time, using performance', () => {
            const time = 100;
            jest.spyOn(global.performance, 'now').mockReturnValue(time);
            Timer.start(tag);
            expect(Timer.get(tag).start).toEqual(time);
        });

        test('should reset end and elapsed of the time object', () => {
            // Setup so that we can call start again, but elapsed and end have value in them
            Timer.start(tag);
            Timer.stop(tag);
            Timer.get(tag).start = undefined;
            // Actual run
            Timer.start(tag);

            expect(Timer.get(tag).start).toBeDefined();
            expect(Timer.get(tag).end).not.toBeDefined();
            expect(Timer.get(tag).elapsed).not.toBeDefined();
        });
    });

    describe('stop()', () => {
        test('should do nothing if no time entry exists', () => {
            jest.spyOn(global.performance, 'now');
            Timer.stop();
            expect(global.performance.now).not.toBeCalled();
        });

        test('should do nothing if no time has been started', () => {
            jest.spyOn(global.performance, 'now');
            Timer.times[tag] = { start: undefined };

            Timer.stop(tag);
            expect(global.performance.now).not.toBeCalled();
        });

        test('should do nothing if it has already been stopped', () => {
            jest.spyOn(global.performance, 'now');
            Timer.times[tag] = { start: 1234, end: 2234 };

            Timer.stop(tag);
            expect(global.performance.now).not.toBeCalled();
        });

        test('should set the end prop, and calculate the elapsed time', () => {
            jest.spyOn(global.performance, 'now').mockReturnValue(5);
            Timer.times[tag] = { start: 3.5 };

            Timer.stop(tag);
            expect(Timer.get(tag).elapsed).toBe(2);
        });

        test('should stop and return the value at the given tag', () => {
            jest.spyOn(global.performance, 'now').mockReturnValue(5);
            Timer.times[tag] = { start: 3.5 };

            expect(Timer.stop(tag).elapsed).toBe(2);
        });
    });

    describe('get()', () => {
        test('should return the value at the given tag', () => {
            const otherTag = 'other';
            Timer.start(tag);
            Timer.start(otherTag);

            expect(Timer.get(tag)).toEqual(Timer.times[tag]);
            expect(Timer.get(otherTag)).toEqual(Timer.times[otherTag]);
            expect(Timer.get('yet another!')).not.toBeDefined();
        });
    });

    describe('reset()', () => {
        test('should reset the time structure values at the given tag', () => {
            Timer.start(tag);
            Timer.stop(tag);
            Timer.reset(tag);

            expect(Timer.get(tag)).toBeDefined();
            expect(Timer.get(tag).start).not.toBeDefined();
            expect(Timer.get(tag).end).not.toBeDefined();
            expect(Timer.get(tag).elapsed).not.toBeDefined();
        });

        test('should reset all of the time structures, when no params supplied', () => {
            Timer.start(tag);
            Timer.stop(tag);
            const other = 'another_tag';
            Timer.start(other);
            Timer.stop(other);

            Timer.reset();

            expect(Timer.get(tag).start).not.toBeDefined();
            expect(Timer.get(tag).end).not.toBeDefined();
            expect(Timer.get(tag).elapsed).not.toBeDefined();
            expect(Timer.get(other).start).not.toBeDefined();
            expect(Timer.get(other).end).not.toBeDefined();
            expect(Timer.get(other).elapsed).not.toBeDefined();
        });

        test('should reset multiple tags given an array of tags', () => {
            Timer.start(tag);
            Timer.stop(tag);
            const other = 'other_tag';
            Timer.start(other);
            Timer.stop(other);
            const another = 'another_tag';
            Timer.start(another);
            Timer.stop(another);
            Timer.reset([tag, other]);

            expect(Timer.get(tag).start).not.toBeDefined();
            expect(Timer.get(tag).end).not.toBeDefined();
            expect(Timer.get(tag).elapsed).not.toBeDefined();
            expect(Timer.get(other).start).not.toBeDefined();
            expect(Timer.get(other).end).not.toBeDefined();
            expect(Timer.get(other).elapsed).not.toBeDefined();
            expect(Timer.get(another).start).toBeDefined();
            expect(Timer.get(another).end).toBeDefined();
            expect(Timer.get(another).elapsed).toBeDefined();
        });
    });

    describe('createTag()', () => {
        test('should create a compliant tag that follows file_<ID>_<NAME>', () => {
            const createdTag = Timer.createTag('my_id', 'my_name');
            expect(createdTag).toBe('file_my_id_my_name');
        });
    });

    describe('create()', () => {
        test('should create a new time structure at "tag" in the times dictionary', () => {
            Timer.create(tag);
            expect(Timer.get(tag)).toEqual({ start: undefined, end: undefined, elapsed: undefined, wasHidden: false });
        });
    });

    describe('visibility tracking', () => {
        let isHidden;

        const setHidden = hidden => {
            isHidden = hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        };

        beforeEach(() => {
            isHidden = false;
            jest.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden);
        });

        test('should not flag a timer that runs entirely in the foreground', () => {
            Timer.start(tag);
            expect(Timer.stop(tag).wasHidden).toBe(false);
        });

        test('should flag a timer started while the page is hidden', () => {
            isHidden = true;
            Timer.start(tag);
            expect(Timer.stop(tag).wasHidden).toBe(true);
        });

        test('should flag a running timer when the page is hidden mid-run, even after it is visible again', () => {
            Timer.start(tag);
            setHidden(true);
            setHidden(false);
            expect(Timer.stop(tag).wasHidden).toBe(true);
        });

        test('should not flag a timer that stopped before the page was hidden', () => {
            Timer.start(tag);
            Timer.stop(tag);
            setHidden(true);
            expect(Timer.get(tag).wasHidden).toBe(false);
        });

        test('should clear the flag on reset so the next run is measured fresh', () => {
            Timer.start(tag);
            setHidden(true);
            Timer.stop(tag);
            Timer.reset(tag);
            setHidden(false);

            Timer.start(tag);
            expect(Timer.stop(tag).wasHidden).toBe(false);
        });

        describe('listener cleanup', () => {
            let addSpy;
            let removeSpy;

            const countCalls = (spy, type) => spy.mock.calls.filter(([name]) => name === type).length;

            beforeEach(() => {
                Timer.reset();
                addSpy = jest.spyOn(document, 'addEventListener');
                removeSpy = jest.spyOn(document, 'removeEventListener');
            });

            test('should remove the listener only when the last running timer stops', () => {
                Timer.start('a');
                Timer.start('b');

                Timer.stop('a');
                expect(countCalls(removeSpy, 'visibilitychange')).toBe(0);

                Timer.stop('b');
                expect(countCalls(removeSpy, 'visibilitychange')).toBe(1);
                expect(removeSpy).toHaveBeenCalledWith('visibilitychange', Timer.handleVisibilityChange);
            });

            test('should remove the listener only when the last running timer is reset by tag', () => {
                Timer.start('a');
                Timer.start('b');

                Timer.reset('a');
                expect(countCalls(removeSpy, 'visibilitychange')).toBe(0);

                Timer.reset('b');
                expect(countCalls(removeSpy, 'visibilitychange')).toBe(1);
            });

            test('should remove the listener once when every timer is reset at once', () => {
                Timer.start('a');
                Timer.start('b');

                Timer.reset();

                expect(countCalls(removeSpy, 'visibilitychange')).toBe(1);
            });

            test('should register the listener again and flag a new timer when the page is hidden after cleanup', () => {
                Timer.start('a');
                Timer.stop('a');
                expect(countCalls(addSpy, 'visibilitychange')).toBe(1);

                Timer.start('b');
                expect(countCalls(addSpy, 'visibilitychange')).toBe(2);

                setHidden(true);
                expect(Timer.stop('b').wasHidden).toBe(true);
            });
        });
    });
});
