import { expect, it } from 'vitest';
import { ToolManager } from '../../server/tools/ToolManager.mjs';

it.each([
  [true, true, 'Calculator khul gaya.'],
  [true, false, 'Calculator ki launch request bheji hai.'],
  [false, false, undefined],
])('renders honest launch feedback ok=%s verified=%s', async (ok, verified, expected) => {
  const output = { ok, verified };
  const result = await ToolManager.prototype.executeVerifiedLocalOpenApp.call({
    shouldRecoverMissingOpenApp: () => ({recover:true, commandApp:'calculator'}),
    handleFunctionCall: async () => ({response:{output}}),
  }, () => {});
  expect(result.summary).toBe(expected);
  expect(result.output).toBe(output);
});
