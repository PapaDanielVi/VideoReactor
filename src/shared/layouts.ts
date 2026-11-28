export type LayoutPresetId =
  | 'fullscreen'
  | 'reaction-split'
  | 'pip-top-right'
  | 'pip-top-left'
  | 'pip-bottom-right'
  | 'pip-bottom-left'
  | 'shorts-center'
  | 'shorts-right';

export interface ObsCanvasSize {
  baseWidth: number;
  baseHeight: number;
}

export interface ObsSceneItemTransform {
  positionX: number;
  positionY: number;
  rotation: number;
  alignment: number;
  boundsType:
    | 'OBS_BOUNDS_NONE'
    | 'OBS_BOUNDS_STRETCH'
    | 'OBS_BOUNDS_SCALE_INNER'
    | 'OBS_BOUNDS_SCALE_OUTER'
    | 'OBS_BOUNDS_SCALE_TO_WIDTH'
    | 'OBS_BOUNDS_SCALE_TO_HEIGHT'
    | 'OBS_BOUNDS_MAX_ONLY';
  boundsAlignment: number;
  boundsWidth: number;
  boundsHeight: number;
}

export interface LayoutPresetMeta {
  id: LayoutPresetId;
  label: string;
  shortLabel: string;
  isVerticalPreset: boolean;
}

export const LAYOUT_PRESETS: readonly LayoutPresetMeta[] = [
  { id: 'fullscreen', label: 'Fullscreen Fit', shortLabel: 'Full', isVerticalPreset: false },
  { id: 'reaction-split', label: 'Reaction Split (Right 72%)', shortLabel: 'Split', isVerticalPreset: false },
  { id: 'pip-top-right', label: 'PiP Top Right', shortLabel: 'PiP TR', isVerticalPreset: false },
  { id: 'pip-top-left', label: 'PiP Top Left', shortLabel: 'PiP TL', isVerticalPreset: false },
  { id: 'pip-bottom-right', label: 'PiP Bottom Right', shortLabel: 'PiP BR', isVerticalPreset: false },
  { id: 'pip-bottom-left', label: 'PiP Bottom Left', shortLabel: 'PiP BL', isVerticalPreset: false },
  { id: 'shorts-center', label: 'Shorts 9:16 Center', shortLabel: '9:16 Mid', isVerticalPreset: true },
  { id: 'shorts-right', label: 'Shorts 9:16 Right', shortLabel: '9:16 Right', isVerticalPreset: true },
];

// OBS alignment bitmask: TOP=4, LEFT=1 -> TOP_LEFT=5, CENTER=0.
const ALIGN_TOP_LEFT = 5;
const ALIGN_CENTER = 0;

export function isVerticalVideo(width: number, height: number): boolean {
  return width > 0 && height > 0 && height > width;
}

export function computeLayoutTransform(
  preset: LayoutPresetId,
  canvas: ObsCanvasSize
): ObsSceneItemTransform {
  const baseWidth = Math.max(1, Math.round(canvas.baseWidth));
  const baseHeight = Math.max(1, Math.round(canvas.baseHeight));
  const margin = Math.round(Math.min(baseWidth, baseHeight) * 0.0333); // ~36px on 1080p

  const pipWidth = Math.round(baseWidth * 0.42);
  const pipHeight = Math.round(pipWidth * (9 / 16));

  const shortsHeight = Math.round(baseHeight * 0.92);
  const shortsWidth = Math.round(shortsHeight * (9 / 16));

  switch (preset) {
    case 'fullscreen':
      return {
        positionX: 0,
        positionY: 0,
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: baseWidth,
        boundsHeight: baseHeight,
      };

    case 'reaction-split': {
      const boxWidth = Math.round(baseWidth * 0.72) - margin;
      const boxHeight = baseHeight - margin * 2;
      return {
        positionX: baseWidth - boxWidth - margin,
        positionY: margin,
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: boxWidth,
        boundsHeight: boxHeight,
      };
    }

    case 'pip-top-right':
      return {
        positionX: baseWidth - pipWidth - margin,
        positionY: margin,
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: pipWidth,
        boundsHeight: pipHeight,
      };

    case 'pip-top-left':
      return {
        positionX: margin,
        positionY: margin,
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: pipWidth,
        boundsHeight: pipHeight,
      };

    case 'pip-bottom-right':
      return {
        positionX: baseWidth - pipWidth - margin,
        positionY: baseHeight - pipHeight - margin,
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: pipWidth,
        boundsHeight: pipHeight,
      };

    case 'pip-bottom-left':
      return {
        positionX: margin,
        positionY: baseHeight - pipHeight - margin,
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: pipWidth,
        boundsHeight: pipHeight,
      };

    case 'shorts-center':
      return {
        positionX: Math.round((baseWidth - shortsWidth) / 2),
        positionY: Math.round((baseHeight - shortsHeight) / 2),
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: shortsWidth,
        boundsHeight: shortsHeight,
      };

    case 'shorts-right':
      return {
        positionX: baseWidth - shortsWidth - margin,
        positionY: Math.round((baseHeight - shortsHeight) / 2),
        rotation: 0,
        alignment: ALIGN_TOP_LEFT,
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: ALIGN_CENTER,
        boundsWidth: shortsWidth,
        boundsHeight: shortsHeight,
      };
  }
}
