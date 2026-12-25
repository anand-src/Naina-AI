export interface ScreenChangeEvaluation {
  isDuplicate: boolean;
  isMeaningfulChange: boolean;
  meanDiff: number;
  changedPixelRatio: number;
}

export interface ScreenChangeOptions {
  duplicateMeanThreshold?: number;
  duplicateRatioThreshold?: number;
  meaningfulMeanThreshold?: number;
  meaningfulRatioThreshold?: number;
  pixelDeltaThreshold?: number;
}

export class ScreenChangeDetector {
  private previousSample: Uint8Array | null = null;
  private readonly duplicateMeanThreshold: number;
  private readonly duplicateRatioThreshold: number;
  private readonly meaningfulMeanThreshold: number;
  private readonly meaningfulRatioThreshold: number;
  private readonly pixelDeltaThreshold: number;

  constructor(options: ScreenChangeOptions = {}) {
    this.duplicateMeanThreshold = options.duplicateMeanThreshold ?? 0.008;
    this.duplicateRatioThreshold = options.duplicateRatioThreshold ?? 0.015;
    this.meaningfulMeanThreshold = options.meaningfulMeanThreshold ?? 0.025;
    this.meaningfulRatioThreshold = options.meaningfulRatioThreshold ?? 0.05;
    this.pixelDeltaThreshold = options.pixelDeltaThreshold ?? 12;
  }

  evaluate(sample: Uint8Array): ScreenChangeEvaluation {
    if (
      !this.previousSample ||
      this.previousSample.length !== sample.length ||
      sample.length === 0
    ) {
      this.previousSample = new Uint8Array(sample);
      return {
        isDuplicate: false,
        isMeaningfulChange: true,
        meanDiff: 1,
        changedPixelRatio: 1,
      };
    }

    let totalDiff = 0;
    let changedCount = 0;

    for (let i = 0; i < sample.length; i++) {
      const diff = Math.abs(sample[i] - this.previousSample[i]);
      totalDiff += diff;
      if (diff >= this.pixelDeltaThreshold) {
        changedCount += 1;
      }
    }

    const meanDiff = totalDiff / (sample.length * 255);
    const changedPixelRatio = changedCount / sample.length;

    const isDuplicate =
      meanDiff < this.duplicateMeanThreshold &&
      changedPixelRatio < this.duplicateRatioThreshold;

    const isMeaningfulChange =
      !isDuplicate &&
      (meanDiff >= this.meaningfulMeanThreshold ||
        changedPixelRatio >= this.meaningfulRatioThreshold);

    if (!isDuplicate) {
      this.previousSample = new Uint8Array(sample);
    }

    return {
      isDuplicate,
      isMeaningfulChange,
      meanDiff,
      changedPixelRatio,
    };
  }

  reset(): void {
    this.previousSample = null;
  }
}
