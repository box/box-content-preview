import React from 'react';
import classNames from 'classnames';
import isFinite from 'lodash/isFinite';
import noop from 'lodash/noop';
import { Text, Toolbar } from '@box/blueprint-web';
import { Comment } from '@box/blueprint-web-assets/icons/Medium';
import { Gray65, Gray80, GrayWhite } from '@box/blueprint-web-assets/tokens/tokens';
import FilmstripV2 from './FilmstripV2';
import IconComment24 from '../icons/IconComment24';
import type { FilmstripSheetSource } from '../../media/filmstripV2';
import { buildClusters, CommentMarker, MarkerCluster, MarkerTick, useDismissableMarkerSelection } from './markers';
import SliderControl from '../slider';
import useScrubPreview, { ScrubPreviewProps } from './useScrubPreview';
import WaveformRangeSelection from '../../media/waveform/WaveformRangeSelection';
import { isPointerOverRange, isRangeCollapsed } from '../../media/waveform/range';
import { createWaveformViewport } from '../../media/waveform/viewport';
import { CommentRangeChange, CommentRangeDraft } from './types';
import { getBufferedTrackStops, getPercent, stopActivationKeyPropagation, stopToolbarKeyPropagation } from './utils';
import './TimeControlsV2.scss';

const TRACK_COLORS = {
    blueprint: { buffered: Gray65, unplayed: Gray80 },
    legacy: { buffered: 'rgb(127, 127, 127)', unplayed: 'rgb(85, 85, 85)' },
};

export type Props = ScrubPreviewProps & {
    aspectRatio?: number;
    bufferedRange?: TimeRanges;
    commentMarkers?: CommentMarker[];
    /** Composer draft drawn on the track. Wins over a viewed range. */
    commentRangeDraft?: CommentRangeDraft | null;
    /** Selected ranged comment. Drawn without handles when no draft is open. */
    commentRangeReadOnly?: CommentRangeDraft | null;
    currentTime?: number;
    durationTime?: number;
    filmstripInterval?: number;
    /** filmstrip_v2 sheets; replaces filmstripUrl and filmstripInterval when set */
    filmstripSheets?: FilmstripSheetSource;
    filmstripUrl?: string;
    fps?: number;
    /** Timespan comments are on: draw ranged comments as spans and lift avatars clear of them. */
    hasCommentRanges?: boolean;
    isBlueprintEnabled?: boolean;
    isPlaying?: boolean;
    onCommentMarkerClick?: (marker: CommentMarker) => void;
    onCommentRangeChange?: (range: CommentRangeChange) => void;
    onCommentRangeClear?: () => void;
    onCommentRangeDragChange?: (isDragging: boolean) => void;
    /** Comment on the open range. Omit to hide the Comment button. */
    onCommentRangeDragCreate?: () => void;
    onHoverTimeChange?: (time: number | null) => void;
    /** Comment at the paused playhead. Omit to hide the button. */
    onPlayheadComment?: () => void;
    /** Called with the scrubber width in CSS pixels whenever it changes */
    onScrubberResize?: (width: number) => void;
    onTimeChange: (volume: number) => void;
};

export default function TimeControlsV2({
    aspectRatio,
    bufferedRange,
    commentMarkers = [],
    commentRangeDraft = null,
    commentRangeReadOnly = null,
    currentTime = 0,
    durationTime = 0,
    filmstripInterval,
    filmstripSheets,
    filmstripUrl,
    fps,
    hasCommentRanges = false,
    isBlueprintEnabled = false,
    isPlaying = false,
    onCommentMarkerClick,
    onCommentRangeChange,
    onCommentRangeClear,
    onCommentRangeDragChange,
    onCommentRangeDragCreate,
    onHoverTimeChange,
    onPlayheadComment,
    onScrub,
    onScrubEnd,
    onScrubStart,
    onScrubberResize,
    onTimeChange,
}: Props): JSX.Element {
    const { handleScrubEnd, handleScrubStart, handleUpdate, isScrubbing } = useScrubPreview({
        onScrub,
        onScrubEnd,
        onScrubStart,
        onTimeChange,
    });
    const [isSliderHovered, setIsSliderHovered] = React.useState(false);
    const [hoverPosition, setHoverPosition] = React.useState(0);
    const [hoverPositionMax, setHoverPositionMax] = React.useState(0);
    const [hoverTime, setHoverTime] = React.useState(0);
    const [trackWidth, setTrackWidth] = React.useState(0);
    const [isRangeDragging, setIsRangeDragging] = React.useState(false);
    const [hoveredMarkerId, setHoveredMarkerId] = React.useState<string | null>(null);
    const scrubberRef = React.useRef<HTMLDivElement>(null);
    const currentTimeRef = React.useRef(0);
    const selectedMarker = React.useMemo(
        () => commentMarkers.find(marker => marker.isSelected) ?? null,
        [commentMarkers],
    );
    const hostSelectedId = selectedMarker?.id ?? null;
    const { containerRef, selectMarker, selectedId } = useDismissableMarkerSelection(
        hostSelectedId,
        selectedMarker?.selectionSeq ?? null,
    );
    const currentValue = isFinite(currentTime) ? currentTime : 0;
    const durationValue = isFinite(durationTime) ? durationTime : 0;
    const currentPercentage = getPercent(currentValue, durationValue);
    currentTimeRef.current = currentValue;

    const commentRange = commentRangeDraft ?? commentRangeReadOnly;
    const isRangeReadOnly = commentRangeDraft == null && commentRangeReadOnly != null;
    const isRangeOpen = !isRangeCollapsed(commentRange);
    const showRange = durationValue > 0 && commentRange != null && (isRangeDragging || !isPlaying || isRangeOpen);
    const showPlayheadComment =
        durationValue > 0 &&
        !!onPlayheadComment &&
        !isPlaying &&
        !isScrubbing &&
        !isRangeDragging &&
        isRangeCollapsed(commentRange);
    const rangeViewport = React.useMemo(
        () =>
            createWaveformViewport({
                durationSec: durationValue,
                heightPx: 0,
                maxZoom: 1,
                scrollLeftPx: 0,
                widthPx: trackWidth,
                zoomLevel: 1,
            }),
        [durationValue, trackWidth],
    );
    const getPlayheadSec = React.useCallback(() => currentTimeRef.current, []);
    const handleRangeDragChange = React.useCallback(
        (isDragging: boolean): void => {
            setIsRangeDragging(isDragging);
            onCommentRangeDragChange?.(isDragging);
        },
        [onCommentRangeDragChange],
    );

    // A press on the track outside an open range drops it, then seeks as usual.
    const handleScrubberPointerDownCapture = (event: React.PointerEvent<HTMLDivElement>): void => {
        const scrubberEl = scrubberRef.current;
        if (!showRange || !isRangeOpen || !commentRange || !onCommentRangeClear || !scrubberEl || event.button > 0) {
            return;
        }
        const { target } = event;
        if (target instanceof Element && target.closest('[data-range-control]')) {
            return;
        }
        const pointerX = event.clientX - scrubberEl.getBoundingClientRect().left;
        if (isPointerOverRange({ pointerX, range: commentRange, viewport: rangeViewport })) {
            return;
        }
        onCommentRangeClear();
    };
    const { buffered: bufferedColor, unplayed: unplayedColor } =
        TRACK_COLORS[isBlueprintEnabled ? 'blueprint' : 'legacy'];
    let track: string;
    if (onScrub) {
        const bufferedStops = getBufferedTrackStops({
            bufferedColor,
            bufferedRange,
            durationTime: durationValue,
            fromPercentage: currentPercentage,
            unplayedColor,
        });
        track = `linear-gradient(to right, ${GrayWhite} calc(${currentPercentage}% - 2.5px), transparent calc(${currentPercentage}% - 2.5px), transparent calc(${currentPercentage}% + 2.5px), ${unplayedColor} calc(${currentPercentage}% + 2.5px), ${bufferedStops})`;
    } else {
        const bufferedAmount = bufferedRange && bufferedRange.length ? bufferedRange.end(bufferedRange.length - 1) : 0;
        const bufferedPercentage = getPercent(bufferedAmount, durationValue);
        track = `linear-gradient(to right, ${GrayWhite} calc(${currentPercentage}% - 2.5px), transparent calc(${currentPercentage}% - 2.5px), transparent calc(${currentPercentage}% + 2.5px), ${bufferedColor} calc(${currentPercentage}% + 2.5px), ${bufferedColor} ${bufferedPercentage}%, ${unplayedColor} ${bufferedPercentage}%, ${unplayedColor} 100%)`;
    }

    React.useLayoutEffect(() => {
        const el = scrubberRef.current;
        if (!el) return undefined;

        setTrackWidth(el.clientWidth);

        const observer = new ResizeObserver(entries => {
            entries.forEach(entry => {
                setTrackWidth(entry.contentRect.width);
            });
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    React.useEffect(() => {
        if (trackWidth > 0) {
            onScrubberResize?.(trackWidth);
        }
    }, [onScrubberResize, trackWidth]);

    const handleMarkerClick = React.useCallback(
        (marker: CommentMarker): void => {
            selectMarker(marker.id);
            onCommentMarkerClick?.(marker);
        },
        [onCommentMarkerClick, selectMarker],
    );

    const clusters = React.useMemo(
        () => buildClusters(commentMarkers, durationValue, trackWidth),
        [commentMarkers, durationValue, trackWidth],
    );
    const handleMarkerHover = (event: React.SyntheticEvent): void => {
        const markerEl = (event.target as Element).closest?.('[data-bp-marker-id]');
        setHoveredMarkerId(markerEl?.getAttribute('data-bp-marker-id') ?? null);
    };
    const clearMarkerHover = (): void => setHoveredMarkerId(null);
    const ghostRanges = React.useMemo(
        () =>
            hasCommentRanges && durationValue > 0
                ? commentMarkers.filter(
                      ({ endTime, id, time }) => endTime != null && endTime > time && id !== selectedId,
                  )
                : [],
        [commentMarkers, durationValue, hasCommentRanges, selectedId],
    );

    const readOnlyRangeEndMs = showRange && isRangeReadOnly && isRangeOpen ? commentRange?.endMs : null;
    const readOnlyRangeStartMs = readOnlyRangeEndMs != null ? commentRange?.startMs : null;

    const trackMask = React.useMemo(() => {
        if (durationValue <= 0) return undefined;

        const toSpan = (startSec: number, endSec: number): { leftPercent: number; rightPercent: number } => ({
            leftPercent: getPercent(startSec, durationValue),
            rightPercent: Math.min(getPercent(endSec, durationValue), 100),
        });
        // A ranged comment's start tick is hidden, so its range alone sets the gap.
        const tickClusters = hasCommentRanges
            ? clusters.filter(({ markers }) => {
                  const [{ endTime, time }] = markers;
                  return markers.length > 1 || endTime == null || endTime <= time;
              })
            : clusters;
        const spans = [
            ...tickClusters.map(({ leftPercent, rightPercent }) => ({ leftPercent, rightPercent })),
            ...ghostRanges.map(({ endTime = 0, time }) => toSpan(time, endTime)),
        ];
        if (readOnlyRangeStartMs != null && readOnlyRangeEndMs != null) {
            spans.push(toSpan(readOnlyRangeStartMs / 1000, readOnlyRangeEndMs / 1000));
        }
        if (spans.length === 0) return undefined;

        const HALF_GAP = 2;
        const stops: string[] = [];

        stops.push('black 0%');
        spans.sort((a, b) => a.leftPercent - b.leftPercent);
        spans.forEach(({ leftPercent, rightPercent }) => {
            const isRange = leftPercent !== rightPercent;
            const leftPad = isRange ? HALF_GAP + 1 : HALF_GAP;
            const rightPad = isRange ? HALF_GAP + 1 : HALF_GAP;
            stops.push(`black calc(${leftPercent}% - ${leftPad}px)`);
            stops.push(`transparent calc(${leftPercent}% - ${leftPad}px)`);
            stops.push(`transparent calc(${rightPercent}% + ${rightPad}px)`);
            stops.push(`black calc(${rightPercent}% + ${rightPad}px)`);
        });
        stops.push('black 100%');

        return `linear-gradient(to right, ${stops.join(', ')})`;
    }, [clusters, durationValue, ghostRanges, hasCommentRanges, readOnlyRangeEndMs, readOnlyRangeStartMs]);

    const handleMouseMove = (newTime: number, newPosition: number, width: number): void => {
        setHoverPosition(newPosition);
        setHoverPositionMax(width);
        setHoverTime(newTime);
        onHoverTimeChange?.(newTime);
    };

    const handleMouseOut = (): void => {
        setIsSliderHovered(false);
        onHoverTimeChange?.(null);
    };

    return (
        <div
            ref={containerRef}
            className={classNames('bp-TimeControlsV2', {
                'bp-TimeControlsV2--blueprint': isBlueprintEnabled,
                'bp-TimeControlsV2--ranges': hasCommentRanges,
            })}
            data-testid="bp-time-controls-v2"
        >
            {(!!filmstripInterval || !!filmstripSheets) && (
                <FilmstripV2
                    aspectRatio={aspectRatio}
                    fps={fps}
                    hasFade={!!onScrub}
                    imageUrl={filmstripUrl}
                    interval={filmstripInterval}
                    isBlueprintEnabled={isBlueprintEnabled}
                    isShown={isSliderHovered && !isScrubbing}
                    position={hoverPosition}
                    positionMax={hoverPositionMax}
                    sheets={filmstripSheets}
                    time={hoverTime}
                />
            )}
            <div
                ref={scrubberRef}
                className="bp-TimeControlsV2-scrubber"
                onBlur={clearMarkerHover}
                onFocus={handleMarkerHover}
                onMouseLeave={clearMarkerHover}
                onMouseOver={handleMarkerHover}
                onPointerDownCapture={handleScrubberPointerDownCapture}
                style={trackMask ? ({ '--bp-track-mask': trackMask } as React.CSSProperties) : undefined}
            >
                <SliderControl
                    className="bp-TimeControlsV2-slider"
                    data-resin-target="timeScrubber"
                    max={durationValue}
                    min={0}
                    onBlur={noop}
                    onFocus={noop}
                    onMouseOut={handleMouseOut}
                    onMouseOver={(): void => setIsSliderHovered(true)}
                    onMove={handleMouseMove}
                    onScrubEnd={handleScrubEnd}
                    onScrubStart={handleScrubStart}
                    onUpdate={handleUpdate}
                    scrubCursor={onScrub ? 'ew-resize' : undefined}
                    step={fps ? 1 / fps : 5}
                    title={__('media_time_slider')}
                    track={track}
                    value={currentValue}
                />
                {ghostRanges.map(({ endTime = 0, id, time }) => {
                    const left = getPercent(time, durationValue);
                    const right = Math.min(getPercent(endTime, durationValue), 100);

                    return (
                        <div
                            key={id}
                            className={classNames('bp-TimeControlsV2-ghostRange', {
                                'bp-TimeControlsV2-ghostRange--hover': id === hoveredMarkerId,
                            })}
                            data-testid="bp-time-controls-ghost-range"
                            style={{ left: `${left}%`, width: `calc(${right - left}% + 4px)` }}
                        />
                    );
                })}
                {durationValue > 0 &&
                    clusters.map(cluster =>
                        cluster.isSinglePoint ? (
                            <MarkerTick
                                key={cluster.id}
                                markers={cluster.markers}
                                onMarkerClick={handleMarkerClick}
                                position={cluster.leftPercent}
                                selectedId={selectedId}
                            />
                        ) : (
                            <MarkerCluster
                                key={cluster.id}
                                cluster={cluster}
                                onMarkerClick={handleMarkerClick}
                                selectedId={selectedId}
                            />
                        ),
                    )}
                {showRange && commentRange && (
                    <WaveformRangeSelection
                        currentTimeSec={currentValue}
                        durationSec={durationValue}
                        getPlayheadSec={getPlayheadSec}
                        interactive={!isRangeReadOnly}
                        isBlueprintEnabled={isBlueprintEnabled}
                        isHighlighted={isRangeDragging}
                        keepHighlight
                        onDragChange={handleRangeDragChange}
                        onDragCreate={!isRangeReadOnly && !isRangeDragging ? onCommentRangeDragCreate : undefined}
                        onRangeChange={!isRangeReadOnly ? onCommentRangeChange : undefined}
                        onRangeClear={!isRangeDragging ? onCommentRangeClear : undefined}
                        range={commentRange}
                        readOnly={isRangeReadOnly}
                        variant="scrubber"
                        viewport={rangeViewport}
                    />
                )}
                {showPlayheadComment && isBlueprintEnabled && (
                    <div
                        className="bp-WaveformRange-comment bp-WaveformRange-comment--blueprint bp-TimeControlsV2-playheadComment"
                        data-testid="bp-time-controls-playhead-comment-toolbar"
                        onKeyDown={stopToolbarKeyPropagation}
                        onPointerDown={event => event.stopPropagation()}
                        onPointerUp={event => event.stopPropagation()}
                        role="presentation"
                        style={{ left: `${currentPercentage}%` }}
                    >
                        <Toolbar.Root aria-label={__('media_range_comment')} colorScheme="dark">
                            <Toolbar.Button
                                className="bp-WaveformRange-commentButton"
                                data-resin-target="videoPlayheadComment"
                                data-target-id="VideoScrubber-commentAtTime"
                                data-testid="bp-time-controls-playhead-comment"
                                onClick={event => {
                                    event.stopPropagation();
                                    onPlayheadComment?.();
                                }}
                            >
                                <Toolbar.Icon icon={Comment} />
                                <Text as="span" color="textOnDarkDefault">
                                    {__('media_range_comment')}
                                </Text>
                            </Toolbar.Button>
                        </Toolbar.Root>
                    </div>
                )}
                {showPlayheadComment && !isBlueprintEnabled && (
                    <button
                        className="bp-WaveformRange-comment bp-TimeControlsV2-playheadComment"
                        data-resin-target="videoPlayheadComment"
                        data-target-id="VideoScrubber-commentAtTime"
                        data-testid="bp-time-controls-playhead-comment"
                        onClick={event => {
                            event.stopPropagation();
                            onPlayheadComment?.();
                        }}
                        onKeyDown={stopActivationKeyPropagation}
                        onPointerDown={event => event.stopPropagation()}
                        onPointerUp={event => event.stopPropagation()}
                        style={{ left: `${currentPercentage}%` }}
                        type="button"
                    >
                        <IconComment24 aria-hidden="true" className="bp-WaveformRange-commentIcon" />
                        {__('media_range_comment')}
                    </button>
                )}
            </div>
        </div>
    );
}
