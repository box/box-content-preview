import React from 'react';
import isFinite from 'lodash/isFinite';
import noop from 'lodash/noop';
import { Gray65, Gray80, GrayWhite } from '@box/blueprint-web-assets/tokens/tokens';
import FilmstripV2 from './FilmstripV2';
import type { FilmstripSheetSource } from '../../media/filmstripV2';
import { buildClusters, CommentMarker, MarkerCluster, MarkerTick, useDismissableMarkerSelection } from './markers';
import SliderControl from '../slider';
import useScrubPreview, { ScrubPreviewProps } from './useScrubPreview';
import { getBufferedTrackStops, getPercent } from './utils';
import './TimeControlsV2.scss';

const TRACK_COLORS = {
    blueprint: { buffered: Gray65, unplayed: Gray80 },
    legacy: { buffered: 'rgb(127, 127, 127)', unplayed: 'rgb(85, 85, 85)' },
};

export type Props = ScrubPreviewProps & {
    aspectRatio?: number;
    bufferedRange?: TimeRanges;
    commentMarkers?: CommentMarker[];
    currentTime?: number;
    durationTime?: number;
    filmstripInterval?: number;
    /** filmstrip_v2 sheets; replaces filmstripUrl and filmstripInterval when set */
    filmstripSheets?: FilmstripSheetSource;
    filmstripUrl?: string;
    fps?: number;
    isBlueprintEnabled?: boolean;
    onCommentMarkerClick?: (marker: CommentMarker) => void;
    onHoverTimeChange?: (time: number | null) => void;
    /** Called with the scrubber width in CSS pixels whenever it changes */
    onScrubberResize?: (width: number) => void;
    onTimeChange: (volume: number) => void;
};

export default function TimeControlsV2({
    aspectRatio,
    bufferedRange,
    commentMarkers = [],
    currentTime = 0,
    durationTime = 0,
    filmstripInterval,
    filmstripSheets,
    filmstripUrl,
    fps,
    isBlueprintEnabled = false,
    onCommentMarkerClick,
    onHoverTimeChange,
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
    const scrubberRef = React.useRef<HTMLDivElement>(null);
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

    const trackMask = React.useMemo(() => {
        if (durationValue <= 0 || clusters.length === 0) return undefined;

        const HALF_GAP = 2;
        const stops: string[] = [];

        stops.push('black 0%');
        clusters.forEach(({ leftPercent, rightPercent }) => {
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
    }, [durationValue, clusters]);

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
            className={`bp-TimeControlsV2${isBlueprintEnabled ? ' bp-TimeControlsV2--blueprint' : ''}`}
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
            </div>
        </div>
    );
}
