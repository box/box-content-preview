import React from 'react';
import { IconButton, Tooltip } from '@box/blueprint-web';
import { ArrowsMaximize, ArrowsMinimize } from '@box/blueprint-web-assets/icons/Medium';
import IconArrowsMaximizeMedium24 from '../icons/IconArrowsMaximizeMedium24';
import IconArrowsMinimizeMedium24 from '../icons/IconArrowsMinimizeMedium24';
import { stopActivationKeyPropagation } from './utils';
import useFullscreen from '../hooks/useFullscreen';
import './VideoControlsFullscreenButton.scss';

export type Props = {
    onFullscreenToggle: (isFullscreen: boolean, toggleFullscreenEl: EventTarget | null) => void;
    isBlueprintEnabled?: boolean;
};

function isFocusVisible(el: Element | null): boolean {
    try {
        return !!el?.matches(':focus-visible');
    } catch {
        return true;
    }
}

export default function VideoControlsFullscreenButton({
    onFullscreenToggle,
    isBlueprintEnabled = false,
}: Props): JSX.Element {
    const isFullscreen = useFullscreen();
    const title = isFullscreen ? __('exit_fullscreen') : __('enter_fullscreen');
    const [isTooltipOpen, setIsTooltipOpen] = React.useState(false);
    const isHoveredRef = React.useRef(false);

    const handleClick = ({ target }: React.MouseEvent): void => {
        onFullscreenToggle(!isFullscreen, target);
    };

    // The viewer refocuses this button after a fullscreen change, mid-relayout. Show the tooltip for
    // hover or keyboard focus only, not for that refocus after a mouse click.
    const handleTooltipOpenChange = (open: boolean): void => {
        if (open && !isHoveredRef.current && !isFocusVisible(document.activeElement)) return;
        setIsTooltipOpen(open);
    };

    if (isBlueprintEnabled) {
        return (
            <Tooltip content={title} onOpenChange={handleTooltipOpenChange} open={isTooltipOpen}>
                <IconButton
                    aria-label={title}
                    data-resin-target="videoFullscreen"
                    data-target-id="VideoFullscreenButton-toggle"
                    icon={isFullscreen ? ArrowsMinimize : ArrowsMaximize}
                    onClick={handleClick}
                    onKeyDown={stopActivationKeyPropagation}
                    onPointerEnter={(): void => {
                        isHoveredRef.current = true;
                    }}
                    onPointerLeave={(): void => {
                        isHoveredRef.current = false;
                    }}
                    size="large"
                    variant="on-dark"
                />
            </Tooltip>
        );
    }

    return (
        <button
            aria-label={title}
            className="bp-VideoControlsFullscreenButton"
            data-resin-target="videoFullscreen"
            onClick={handleClick}
            onKeyDown={stopActivationKeyPropagation}
            title={title}
            type="button"
        >
            {isFullscreen ? <IconArrowsMinimizeMedium24 /> : <IconArrowsMaximizeMedium24 />}
        </button>
    );
}
