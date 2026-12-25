import {describe,it,expect} from 'vitest';
import {SpeechTrack,rest} from '../../src/motion/speech';

describe('Naina articulation',()=>{
  it('reads the audible part of a queue, including pauses and the last short frame',()=>{
    const pcm=new Float32Array(2400+6);
    pcm.fill(.1,480,1440);
    pcm.fill(.15,2400);
    const track=new SpeechTrack(pcm,24000);
    expect(track.at(-.1)).toEqual(rest);
    expect(track.at(.01)).toEqual(rest);
    expect(track.at(.035).open).toBeGreaterThan(.5);
    expect(track.at(.082)).toEqual(rest);
    expect(track.at(.1001).open).toBeGreaterThan(0);
    expect(track.at(track.duration)).toEqual(rest);
  });
  it('reduces jaw opening for high frequency consonant-like energy',()=>{
    const bass=new Float32Array(480).fill(.15);
    const air=bass.map((x,i)=>i%2?x:-x);
    const low=new SpeechTrack(bass,24000).at(0);
    const high=new SpeechTrack(air,24000).at(0);
    expect(low.open).toBeGreaterThan(high.open);
    expect(low.round).toBeGreaterThan(high.round);
    expect(high.wide).toBeGreaterThan(low.wide);
  });
});
