import React, { act } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fullscreen from '../../../../Fullscreen';
import BlueprintProviders from '../../../../BlueprintProviders';
import VideoControlsFullscreenButton from '../VideoControlsFullscreenButton';

describe('VideoControlsFullscreenButton', () => {
    const renderComponent = (props = {}) =>
        render(<VideoControlsFullscreenButton onFullscreenToggle={jest.fn()} {...props} />, {
            wrapper: BlueprintProviders,
        });

    describe('render', () => {
        test('should render the fullscreen button', () => {
            renderComponent();
            expect(screen.getByRole('button', { name: /fullscreen/i })).toBeInTheDocument();
        });

        test('should render with enter fullscreen title by default', () => {
            renderComponent();
            expect(screen.getByTitle('Enter fullscreen')).toBeInTheDocument();
        });

        test('should label the native button', () => {
            renderComponent();
            expect(screen.getByRole('button')).toHaveAttribute('aria-label', 'Enter fullscreen');
        });

        test('should render maximize icon when not fullscreen', () => {
            renderComponent();
            expect(screen.getByTestId('IconArrowsMaximizeMedium24')).toBeInTheDocument();
        });

        test('should render without inline positioning', () => {
            renderComponent();
            expect(screen.getByRole('button', { name: /fullscreen/i })).not.toHaveAttribute('style');
        });
    });

    describe('fullscreen state', () => {
        test('should show minimize icon and exit title when fullscreen', () => {
            renderComponent();

            act(() => {
                fullscreen.enter();
            });

            expect(screen.getByTestId('IconArrowsMinimizeMedium24')).toBeInTheDocument();
            expect(screen.getByTitle('Exit fullscreen')).toBeInTheDocument();
        });

        test('should show maximize icon and enter title when exiting fullscreen', () => {
            renderComponent();

            act(() => {
                fullscreen.enter();
            });

            act(() => {
                fullscreen.exit();
            });

            expect(screen.getByTestId('IconArrowsMaximizeMedium24')).toBeInTheDocument();
            expect(screen.getByTitle('Enter fullscreen')).toBeInTheDocument();
        });
    });

    describe('event handlers', () => {
        test('should call onFullscreenToggle with true when clicked in non-fullscreen state', async () => {
            const onToggle = jest.fn();
            renderComponent({ onFullscreenToggle: onToggle });

            await userEvent.click(screen.getByRole('button', { name: /fullscreen/i }));

            expect(onToggle).toHaveBeenCalledWith(true, expect.any(Object));
        });

        test('should call onFullscreenToggle with false when clicked in fullscreen state', async () => {
            const onToggle = jest.fn();
            renderComponent({ onFullscreenToggle: onToggle });

            act(() => {
                fullscreen.enter();
            });

            await userEvent.click(screen.getByRole('button', { name: /fullscreen/i }));

            expect(onToggle).toHaveBeenCalledWith(false, expect.any(Object));
        });
    });

    describe('Blueprint', () => {
        test('should render a Blueprint fullscreen button with resin and labels', async () => {
            const onToggle = jest.fn();
            renderComponent({ onFullscreenToggle: onToggle, isBlueprintEnabled: true });

            const button = screen.getByRole('button', { name: /fullscreen/i });
            expect(button).toHaveAttribute('data-resin-target', 'videoFullscreen');
            expect(button).toHaveAccessibleName('Enter fullscreen');
            expect(button).not.toHaveAttribute('title');

            await userEvent.click(button);
            expect(onToggle).toHaveBeenCalledWith(true, expect.any(Object));
        });

        test('should not show the tooltip when the viewer refocuses the button after a click', () => {
            renderComponent({ isBlueprintEnabled: true });
            const button = screen.getByRole('button', { name: /fullscreen/i });
            jest.spyOn(button, 'matches').mockImplementation(selector => selector !== ':focus-visible');

            act(() => {
                button.focus();
            });

            expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        });

        test('should show the tooltip on keyboard focus', async () => {
            renderComponent({ isBlueprintEnabled: true });
            const button = screen.getByRole('button', { name: /fullscreen/i });
            jest.spyOn(button, 'matches').mockImplementation(selector => selector === ':focus-visible');

            act(() => {
                button.focus();
            });

            expect(await screen.findByRole('tooltip')).toHaveTextContent('Enter fullscreen');
        });

        test('should show the tooltip on hover', async () => {
            renderComponent({ isBlueprintEnabled: true });

            await userEvent.hover(screen.getByRole('button', { name: /fullscreen/i }));

            expect(await screen.findByRole('tooltip')).toHaveTextContent('Enter fullscreen');
        });
    });
});
