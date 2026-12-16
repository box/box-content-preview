import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import TimeControlsV2 from '../TimeControlsV2';
import SliderControl from '../../slider/SliderControl';
import { CommentMarker } from '../markers';

jest.mock('../../slider/SliderControl', () => {
    return jest.fn(props => (
        <div data-testid="bp-slider-control-mock" data-track={props.track}>
            <div
                className="bp-SliderControl-track"
                data-testid="bp-slider-control-track"
                style={{ backgroundImage: props.track }}
            />
        </div>
    ));
});

const mockResizeObserver = jest.fn().mockImplementation(() => ({
    disconnect: jest.fn(),
    observe: jest.fn(),
    unobserve: jest.fn(),
}));
(global as unknown as { ResizeObserver: jest.Mock }).ResizeObserver = mockResizeObserver;

beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 600 });
});

afterAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 0 });
});

describe('TimeControlsV2', () => {
    const defaultProps = {
        onTimeChange: jest.fn(),
    };

    describe('filmstrip', () => {
        test('should pass isBlueprintEnabled to the filmstrip', () => {
            const { rerender } = render(<TimeControlsV2 {...defaultProps} filmstripInterval={1} />);
            expect(
                screen.getByTestId('bp-FilmstripV2-time').querySelector('[data-typography]'),
            ).not.toBeInTheDocument();

            rerender(<TimeControlsV2 {...defaultProps} filmstripInterval={1} isBlueprintEnabled />);
            expect(screen.getByTestId('bp-FilmstripV2-time').querySelector('[data-typography]')).toBeInTheDocument();
        });

        test('should show the filmstrip for filmstrip_v2 sheets without a legacy interval', () => {
            const filmstripSheets = { getTile: jest.fn(), isSheetUnavailableAt: jest.fn(), requestSheetAt: jest.fn() };
            render(<TimeControlsV2 {...defaultProps} filmstripSheets={filmstripSheets} />);

            expect(screen.getByTestId('bp-FilmstripV2')).toBeInTheDocument();
        });

        test('should not show the filmstrip without a legacy interval or sheets', () => {
            render(<TimeControlsV2 {...defaultProps} />);

            expect(screen.queryByTestId('bp-FilmstripV2')).not.toBeInTheDocument();
        });
    });

    describe('scrubber size', () => {
        test('should report the scrubber width when it renders and when it resizes', () => {
            const onScrubberResize = jest.fn();
            render(<TimeControlsV2 {...defaultProps} onScrubberResize={onScrubberResize} />);

            expect(onScrubberResize).toHaveBeenLastCalledWith(600);

            const [handleResize] = mockResizeObserver.mock.calls[mockResizeObserver.mock.calls.length - 1];
            act(() => handleResize([{ contentRect: { width: 720 } }]));

            expect(onScrubberResize).toHaveBeenLastCalledWith(720);
        });
    });

    describe('scrub preview', () => {
        const getSliderProps = () => (SliderControl as jest.Mock).mock.calls.at(-1)[0];
        const startScrub = (time: number) =>
            act(() => {
                getSliderProps().onScrubStart();
                getSliderProps().onUpdate(time);
            });

        test('should seek on every update and keep the plain filmstrip when onScrub is not passed', () => {
            const onTimeChange = jest.fn();
            const { container } = render(
                <TimeControlsV2 {...defaultProps} filmstripInterval={1} onTimeChange={onTimeChange} />,
            );
            const filmstrip = container.querySelector('.bp-FilmstripV2');

            act(() => getSliderProps().onMouseOver());
            act(() => getSliderProps().onUpdate(10));

            expect(onTimeChange).toHaveBeenCalledWith(10);
            expect(filmstrip).toHaveClass('bp-is-shown');
            expect(filmstrip).not.toHaveClass('bp-FilmstripV2--fade');
            expect(getSliderProps().onScrubStart).toBeUndefined();
            expect(getSliderProps().scrubCursor).toBeUndefined();
        });

        test('should preview the drag through onScrub, hide the filmstrip, and seek once on release', () => {
            const onScrub = jest.fn();
            const onScrubEnd = jest.fn();
            const onScrubStart = jest.fn();
            const onTimeChange = jest.fn();
            const { container } = render(
                <TimeControlsV2
                    {...defaultProps}
                    filmstripInterval={1}
                    onScrub={onScrub}
                    onScrubEnd={onScrubEnd}
                    onScrubStart={onScrubStart}
                    onTimeChange={onTimeChange}
                />,
            );
            const filmstrip = container.querySelector('.bp-FilmstripV2');
            expect(filmstrip).toHaveClass('bp-FilmstripV2--fade');
            expect(getSliderProps().scrubCursor).toBe('ew-resize');

            act(() => getSliderProps().onMouseOver());
            startScrub(10);
            startScrub(20);
            expect(onScrubStart).toHaveBeenCalledTimes(1);
            expect(onScrub.mock.calls).toEqual([[10], [20]]);
            expect(filmstrip).not.toHaveClass('bp-is-shown');

            act(() => getSliderProps().onScrubEnd());
            expect(onScrubEnd).toHaveBeenCalledWith(20);
            expect(onTimeChange).not.toHaveBeenCalled();
            expect(filmstrip).toHaveClass('bp-is-shown');
        });

        test('should seek right away for keyboard updates outside a drag', () => {
            const onScrub = jest.fn();
            const onTimeChange = jest.fn();
            render(<TimeControlsV2 onScrub={onScrub} onScrubEnd={jest.fn()} onTimeChange={onTimeChange} />);

            act(() => getSliderProps().onUpdate(15));

            expect(onTimeChange).toHaveBeenCalledWith(15);
            expect(onScrub).not.toHaveBeenCalled();
        });

        test('should report the hovered time and clear it when the pointer leaves', () => {
            const onHoverTimeChange = jest.fn();
            render(<TimeControlsV2 {...defaultProps} onHoverTimeChange={onHoverTimeChange} />);

            act(() => getSliderProps().onMove(12, 100, 600));
            act(() => getSliderProps().onMouseOut());

            expect(onHoverTimeChange.mock.calls).toEqual([[12], [null]]);
        });
    });

    describe('comment markers', () => {
        const markers: CommentMarker[] = [
            { id: 'marker-1', time: 10, type: 'comment' as const, initial: 'A', colorIndex: 0 },
            { id: 'marker-2', time: 30, type: 'annotation' as const, initial: 'B', colorIndex: 1 },
        ];

        test('should not render markers when durationTime is 0', () => {
            render(<TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={0} />);
            expect(screen.queryAllByTestId('bp-time-controls-marker')).toHaveLength(0);
        });

        test('should render markers when durationTime is positive', () => {
            render(<TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />);
            expect(screen.getAllByTestId('bp-time-controls-marker')).toHaveLength(2);
        });

        test('should position markers based on time percentage', () => {
            render(<TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />);
            const markerEls = screen.getAllByTestId('bp-time-controls-marker');
            // 10/60 * 100 = 16.6667%
            expect(markerEls[0]).toHaveStyle({ left: '16.6667%' });
            // 30/60 * 100 = 50%
            expect(markerEls[1]).toHaveStyle({ left: '50%' });
        });

        test('should call onCommentMarkerClick when a marker is clicked', async () => {
            const user = userEvent.setup();
            const onCommentMarkerClick = jest.fn();
            render(
                <TimeControlsV2
                    {...defaultProps}
                    commentMarkers={markers}
                    durationTime={60}
                    onCommentMarkerClick={onCommentMarkerClick}
                />,
            );

            const markerEls = screen.getAllByTestId('bp-time-controls-marker');
            await user.click(markerEls[0]);
            expect(onCommentMarkerClick).toHaveBeenCalledWith(markers[0]);
        });

        test('should not render markers when commentMarkers is empty', () => {
            render(<TimeControlsV2 {...defaultProps} commentMarkers={[]} durationTime={60} />);
            expect(screen.queryAllByTestId('bp-time-controls-marker')).toHaveLength(0);
        });

        test('should render MarkerAvatar with correct props', () => {
            const markersWithAvatar: CommentMarker[] = [
                { id: 'marker-img', time: 15, avatarUrl: 'https://example.com/pic.jpg', colorIndex: 2 },
            ];
            const { container } = render(
                <TimeControlsV2 {...defaultProps} commentMarkers={markersWithAvatar} durationTime={60} />,
            );
            const img = container.querySelector('img');
            expect(img).toHaveAttribute('src', 'https://example.com/pic.jpg');
        });

        test('should render MarkerAvatar initial when no avatarUrl', () => {
            const markersWithInitial: CommentMarker[] = [{ id: 'marker-init', time: 20, initial: 'Z', colorIndex: 4 }];
            render(<TimeControlsV2 {...defaultProps} commentMarkers={markersWithInitial} durationTime={60} />);
            expect(screen.getByText('Z')).toBeInTheDocument();
        });

        test('should ring a marker after click and drop the ring on pointerdown outside', async () => {
            const user = userEvent.setup();
            render(<TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />);

            const markerEl = screen.getAllByTestId('bp-time-controls-marker')[0];
            await user.click(markerEl);
            expect(markerEl).toHaveClass('bp-TimeControlsV2-marker--selected');

            await user.click(document.body);
            expect(markerEl).not.toHaveClass('bp-TimeControlsV2-marker--selected');
        });

        test('should show the ring when the host marks a comment selected', () => {
            render(
                <TimeControlsV2
                    {...defaultProps}
                    commentMarkers={[{ ...markers[0], isSelected: true }, markers[1]]}
                    durationTime={60}
                />,
            );

            expect(screen.getAllByTestId('bp-time-controls-marker')[0]).toHaveClass(
                'bp-TimeControlsV2-marker--selected',
            );
        });
    });

    describe('clustering', () => {
        test('should render MarkerCluster for markers within 2px of each other', () => {
            // trackWidth=600, duration=60 => 10px/s. Markers at 10s and 10.1s => 1px apart
            const markers: CommentMarker[] = [
                { id: 'm1', time: 10, initial: 'A', colorIndex: 0 },
                { id: 'm2', time: 10.1, initial: 'B', colorIndex: 1 },
            ];
            const { container } = render(
                <TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />,
            );
            expect(container.querySelector('.bp-MarkerCluster')).toBeInTheDocument();
        });

        test('should render grouped MarkerTick for markers at the same timestamp', () => {
            const markers: CommentMarker[] = [
                { id: 'm1', time: 10, initial: 'A', colorIndex: 0 },
                { id: 'm2', time: 10, initial: 'B', colorIndex: 1 },
            ];
            const { container } = render(
                <TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />,
            );
            expect(container.querySelector('.bp-TimeControlsV2-marker--group')).toBeInTheDocument();
            expect(container.querySelector('.bp-MarkerAvatarStack')).toBeInTheDocument();
        });

        test('should render individual MarkerTicks for markers far apart', () => {
            const markers: CommentMarker[] = [
                { id: 'm1', time: 10, initial: 'A', colorIndex: 0 },
                { id: 'm2', time: 30, initial: 'B', colorIndex: 1 },
            ];
            const { container } = render(
                <TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />,
            );
            expect(screen.getAllByTestId('bp-time-controls-marker')).toHaveLength(2);
            expect(container.querySelector('.bp-MarkerCluster')).not.toBeInTheDocument();
            expect(container.querySelector('.bp-TimeControlsV2-marker--group')).not.toBeInTheDocument();
        });

        test('should call onCommentMarkerClick when a grouped marker tick is clicked', async () => {
            const user = userEvent.setup();
            const onCommentMarkerClick = jest.fn();
            const markers: CommentMarker[] = [
                { id: 'm1', time: 10, initial: 'A', colorIndex: 0 },
                { id: 'm2', time: 10, initial: 'B', colorIndex: 1 },
            ];
            const { container } = render(
                <TimeControlsV2
                    {...defaultProps}
                    commentMarkers={markers}
                    durationTime={60}
                    onCommentMarkerClick={onCommentMarkerClick}
                />,
            );
            const groupTick = container.querySelector('.bp-TimeControlsV2-marker-tick') as HTMLElement;
            await user.click(groupTick);
            expect(onCommentMarkerClick).toHaveBeenCalledWith(markers[0]);
        });
    });

    describe('buffered range', () => {
        const createMockBufferedRange = (end: number): TimeRanges => ({
            length: 1,
            start: () => 0,
            end: () => end,
        });

        test('should render played, buffered, and unplayed colors in track gradient', () => {
            render(
                <TimeControlsV2
                    {...defaultProps}
                    bufferedRange={createMockBufferedRange(30)}
                    currentTime={10}
                    durationTime={60}
                />,
            );
            const trackProp = (SliderControl as jest.Mock).mock.calls.at(-1)[0].track as string;
            expect(trackProp).toMatch(/^linear-gradient\(to right, #ffffff /);
            expect(trackProp).toContain('rgb(127, 127, 127)');
            expect(trackProp).toContain('rgb(85, 85, 85)');
            expect(trackProp).toContain('50%');
        });

        test('should default to 0% buffered when bufferedRange is undefined', () => {
            render(<TimeControlsV2 {...defaultProps} currentTime={10} durationTime={60} />);
            const trackProp = (SliderControl as jest.Mock).mock.calls.at(-1)[0].track as string;
            expect(trackProp).toContain('rgb(127, 127, 127)');
            expect(trackProp).toContain('rgb(85, 85, 85)');
        });

        test('should leave gaps between buffered ranges unbuffered only when onScrub is passed', () => {
            const bufferedRange = {
                end: (index: number) => [6, 42][index],
                length: 2,
                start: (index: number) => [0, 30][index],
            } as unknown as TimeRanges;
            const { rerender } = render(
                <TimeControlsV2 {...defaultProps} bufferedRange={bufferedRange} currentTime={3} durationTime={60} />,
            );
            const legacyTrack = (SliderControl as jest.Mock).mock.calls.at(-1)[0].track as string;
            expect(legacyTrack).toContain('rgb(127, 127, 127) 70%, rgb(85, 85, 85) 70%');
            expect(legacyTrack).not.toContain('rgb(85, 85, 85) 50%');

            rerender(
                <TimeControlsV2
                    {...defaultProps}
                    bufferedRange={bufferedRange}
                    currentTime={3}
                    durationTime={60}
                    onScrub={jest.fn()}
                />,
            );
            const multiRangeTrack = (SliderControl as jest.Mock).mock.calls.at(-1)[0].track as string;
            expect(multiRangeTrack).toContain('rgb(127, 127, 127) 10%, rgb(85, 85, 85) 10%, rgb(85, 85, 85) 50%');
            expect(multiRangeTrack).toContain('rgb(127, 127, 127) 50%, rgb(127, 127, 127) 70%, rgb(85, 85, 85) 70%');
        });

        test('should use Blueprint gray tokens for buffered and unplayed when isBlueprintEnabled', () => {
            render(
                <TimeControlsV2
                    {...defaultProps}
                    bufferedRange={createMockBufferedRange(30)}
                    currentTime={10}
                    durationTime={60}
                    isBlueprintEnabled
                />,
            );
            const trackProp = (SliderControl as jest.Mock).mock.calls.at(-1)[0].track as string;
            expect(trackProp).toMatch(/^linear-gradient\(to right, #ffffff /);
            expect(trackProp).toContain('#6f6f6f calc(16.6');
            expect(trackProp).toContain('#6f6f6f 50%, #4e4e4e 50%, #4e4e4e 100%');
            expect(trackProp).not.toContain('rgb(');
        });
    });

    describe('blueprint modifier', () => {
        test('should add the Blueprint modifier class only when isBlueprintEnabled', () => {
            const { rerender } = render(<TimeControlsV2 {...defaultProps} />);
            expect(screen.getByTestId('bp-time-controls-v2')).not.toHaveClass('bp-TimeControlsV2--blueprint');

            rerender(<TimeControlsV2 {...defaultProps} isBlueprintEnabled />);
            expect(screen.getByTestId('bp-time-controls-v2')).toHaveClass('bp-TimeControlsV2--blueprint');
        });
    });

    describe('track mask', () => {
        test('should not set --bp-track-mask when there are no markers', () => {
            const { container } = render(<TimeControlsV2 {...defaultProps} durationTime={60} />);
            const scrubber = container.querySelector('.bp-TimeControlsV2-scrubber');
            expect(scrubber).not.toHaveAttribute('style');
        });

        test('should set --bp-track-mask CSS variable when markers are present', () => {
            const markers: CommentMarker[] = [{ id: 'm1', time: 30 }];
            const { container } = render(
                <TimeControlsV2 {...defaultProps} commentMarkers={markers} durationTime={60} />,
            );
            const scrubber = container.querySelector('.bp-TimeControlsV2-scrubber');
            const style = scrubber?.getAttribute('style') ?? '';
            expect(style).toContain('--bp-track-mask');
            expect(style).toContain('linear-gradient');
        });
    });

    describe('comment ranges', () => {
        const rangeProps = { ...defaultProps, currentTime: 15, durationTime: 60, hasCommentRanges: true };

        test('should not draw a range without one', () => {
            render(<TimeControlsV2 {...rangeProps} />);

            expect(screen.queryByTestId('bp-waveform-range')).not.toBeInTheDocument();
        });

        test('should draw the draft with handles', () => {
            render(<TimeControlsV2 {...rangeProps} commentRangeDraft={{ endMs: 20000, startMs: 10000 }} />);

            expect(screen.getByTestId('bp-waveform-range')).toHaveClass('bp-WaveformRange--scrubber');
            expect(screen.getByTestId('bp-waveform-range-handle-start')).toHaveAttribute(
                'data-target-id',
                'VideoScrubber-resizeRangeStart',
            );
        });

        test('should draw a ghost for each unselected ranged comment', () => {
            const commentMarkers = [
                { endTime: 30, id: 'range', time: 15 },
                { id: 'point', time: 40 },
                { endTime: 55, id: 'selected', isSelected: true, time: 45 },
            ];
            render(<TimeControlsV2 {...rangeProps} commentMarkers={commentMarkers} />);

            const ghosts = screen.getAllByTestId('bp-time-controls-ghost-range');
            expect(ghosts).toHaveLength(1);
            expect(ghosts[0]).toHaveStyle({ left: '25%', width: 'calc(25% + 4px)' });
        });

        describe('track mask', () => {
            const getTrackMask = (container: HTMLElement): string =>
                container.querySelector('.bp-TimeControlsV2-scrubber')?.getAttribute('style') ?? '';

            test('should cut the track under a ghost range, in time order', () => {
                const commentMarkers = [
                    { endTime: 30, id: 'range', time: 15 },
                    { id: 'point', time: 40 },
                ];
                const { container } = render(<TimeControlsV2 {...rangeProps} commentMarkers={commentMarkers} />);
                const mask = getTrackMask(container);

                expect(mask).toContain('transparent calc(25% - 3px)');
                expect(mask).toContain('transparent calc(50% + 3px)');
                expect(mask).not.toContain('calc(25% + 2px)');
                expect(mask.indexOf('calc(50% + 3px)')).toBeLessThan(mask.indexOf('calc(66.66'));
            });

            test('should cut the track under a viewed range', () => {
                const { container } = render(
                    <TimeControlsV2 {...rangeProps} commentRangeReadOnly={{ endMs: 30000, startMs: 15000 }} />,
                );
                const mask = getTrackMask(container);

                expect(mask).toContain('transparent calc(25% - 3px)');
                expect(mask).toContain('transparent calc(50% + 3px)');
            });

            test('should not cut the track under a draft', () => {
                const { container } = render(
                    <TimeControlsV2 {...rangeProps} commentRangeDraft={{ endMs: 30000, startMs: 15000 }} />,
                );

                expect(getTrackMask(container)).not.toContain('--bp-track-mask');
            });
        });

        test('should not draw ghosts when timespan comments are off', () => {
            const commentMarkers = [{ endTime: 30, id: 'range', time: 15 }];
            render(<TimeControlsV2 {...rangeProps} commentMarkers={commentMarkers} hasCommentRanges={false} />);

            expect(screen.queryByTestId('bp-time-controls-ghost-range')).not.toBeInTheDocument();
            expect(screen.getByTestId('bp-time-controls-v2')).not.toHaveClass('bp-TimeControlsV2--ranges');
        });

        test('should brighten a ghost while its avatar is hovered', () => {
            const commentMarkers = [
                { endTime: 30, id: 'range', time: 15 },
                { id: 'point', time: 40 },
            ];
            render(<TimeControlsV2 {...rangeProps} commentMarkers={commentMarkers} />);

            const ghost = screen.getByTestId('bp-time-controls-ghost-range');
            const [rangeMarker, pointMarker] = screen.getAllByTestId('bp-time-controls-marker');

            fireEvent.mouseOver(rangeMarker);
            expect(ghost).toHaveClass('bp-TimeControlsV2-ghostRange--hover');

            fireEvent.mouseOver(pointMarker);
            expect(ghost).not.toHaveClass('bp-TimeControlsV2-ghostRange--hover');

            fireEvent.mouseOver(rangeMarker);
            fireEvent.mouseLeave(
                screen.getByTestId('bp-time-controls-v2').querySelector('.bp-TimeControlsV2-scrubber')!,
            );
            expect(ghost).not.toHaveClass('bp-TimeControlsV2-ghostRange--hover');
        });

        test('should draw a viewed range without handles', () => {
            render(<TimeControlsV2 {...rangeProps} commentRangeReadOnly={{ endMs: 20000, startMs: 10000 }} />);

            expect(screen.getByTestId('bp-waveform-range')).toHaveAttribute('data-readonly', 'true');
            expect(screen.queryByTestId('bp-waveform-range-handle-start')).not.toBeInTheDocument();
        });

        test('should hide a point draft while playing', () => {
            render(<TimeControlsV2 {...rangeProps} commentRangeDraft={{ endMs: null, startMs: 15000 }} isPlaying />);

            expect(screen.queryByTestId('bp-waveform-range')).not.toBeInTheDocument();
        });

        test('should offer Comment on the open range', async () => {
            const onCommentRangeDragCreate = jest.fn();
            render(
                <TimeControlsV2
                    {...rangeProps}
                    commentRangeDraft={{ endMs: 20000, startMs: 10000 }}
                    onCommentRangeDragCreate={onCommentRangeDragCreate}
                />,
            );

            await userEvent.click(screen.getByTestId('bp-waveform-range-comment'));

            expect(onCommentRangeDragCreate).toHaveBeenCalled();
        });

        test('should drop an open range on a press outside it, and keep it on a press inside', () => {
            const onCommentRangeClear = jest.fn();
            render(
                <TimeControlsV2
                    {...rangeProps}
                    commentRangeDraft={{ endMs: 20000, startMs: 10000 }}
                    onCommentRangeClear={onCommentRangeClear}
                />,
            );
            const scrubber = screen.getByTestId('bp-slider-control-mock');
            // jsdom has no PointerEvent, so fireEvent.pointerDown drops clientX.
            const pressAt = (clientX: number): boolean =>
                fireEvent(scrubber, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX }));

            pressAt(150);
            expect(onCommentRangeClear).not.toHaveBeenCalled();

            pressAt(400);
            expect(onCommentRangeClear).toHaveBeenCalledTimes(1);
        });

        test('should keep an open range on a press on its handle', () => {
            const onCommentRangeClear = jest.fn();
            render(
                <TimeControlsV2
                    {...rangeProps}
                    commentRangeDraft={{ endMs: 20000, startMs: 10000 }}
                    onCommentRangeClear={onCommentRangeClear}
                />,
            );

            const handle = screen.getByTestId('bp-waveform-range-handle-end');
            handle.setPointerCapture = jest.fn();

            fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 400 }));

            expect(onCommentRangeClear).not.toHaveBeenCalled();
        });

        describe('playhead Comment', () => {
            test('should show at the paused playhead and start a comment', async () => {
                const onPlayheadComment = jest.fn();
                render(<TimeControlsV2 {...rangeProps} onPlayheadComment={onPlayheadComment} />);

                const button = screen.getByTestId('bp-time-controls-playhead-comment');
                expect(button).toHaveStyle({ left: '25%' });

                await userEvent.click(button);

                expect(onPlayheadComment).toHaveBeenCalled();
            });

            test('should use the Blueprint toolbar when Blueprint is on', () => {
                render(<TimeControlsV2 {...rangeProps} isBlueprintEnabled onPlayheadComment={jest.fn()} />);

                expect(screen.getByTestId('bp-time-controls-playhead-comment-toolbar')).toBeInTheDocument();
            });

            test.each([' ', 'Enter'])('should keep %p from reaching the media shortcuts', key => {
                const onParentKeyDown = jest.fn();
                render(
                    <div onKeyDown={onParentKeyDown} role="presentation">
                        <TimeControlsV2 {...rangeProps} onPlayheadComment={jest.fn()} />
                    </div>,
                );

                fireEvent.keyDown(screen.getByTestId('bp-time-controls-playhead-comment'), { key });

                expect(onParentKeyDown).not.toHaveBeenCalled();
            });

            test.each`
                name                 | props
                ${'playing'}         | ${{ isPlaying: true }}
                ${'a range is open'} | ${{ commentRangeDraft: { endMs: 20000, startMs: 10000 } }}
                ${'no handler'}      | ${{ onPlayheadComment: undefined }}
            `('should hide while $name', ({ props }) => {
                render(<TimeControlsV2 {...rangeProps} onPlayheadComment={jest.fn()} {...props} />);

                expect(screen.queryByTestId('bp-time-controls-playhead-comment')).not.toBeInTheDocument();
            });
        });
    });
});
