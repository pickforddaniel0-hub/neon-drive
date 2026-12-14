/* Neon Drive: all sound is synthesized live with the Web Audio API (no audio files). */
const Sound = (() => {
  let ac = null, master, musicBus, sfxBus, comp;
  let engOsc1, engOsc2, engFilter, engGain, nitroNoise, nitroGain;
  let musicOn = true, started = false, nextNote = 0, step = 0, timer = null;
  const BPM = 112, S16 = 60 / BPM / 4;
  // A minor: Am - F - C - G (one chord per bar)
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const BASS = [45, 41, 36, 43];
  const ARP = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1, 2, 1, 0, 1];
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function init() {
    if (ac) return;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4;
    master = ac.createGain(); master.gain.value = 0.8;
    musicBus = ac.createGain(); musicBus.gain.value = 0.55;
    sfxBus = ac.createGain(); sfxBus.gain.value = 0.9;
    musicBus.connect(comp); sfxBus.connect(comp); comp.connect(master); master.connect(ac.destination);

    // engine: two detuned saws through a lowpass
    engFilter = ac.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.frequency.value = 600; engFilter.Q.value = 6;
    engGain = ac.createGain(); engGain.gain.value = 0;
    engOsc1 = ac.createOscillator(); engOsc1.type = 'sawtooth';
    engOsc2 = ac.createOscillator(); engOsc2.type = 'square'; engOsc2.detune.value = -1200;
    engOsc1.connect(engFilter); engOsc2.connect(engFilter); engFilter.connect(engGain); engGain.connect(sfxBus);
    engOsc1.start(); engOsc2.start();

    // nitro: looping filtered noise
    nitroNoise = ac.createBufferSource(); nitroNoise.buffer = noiseBuf(2); nitroNoise.loop = true;
    const nf = ac.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 1800; nf.Q.value = 0.7;
    nitroGain = ac.createGain(); nitroGain.gain.value = 0;
    nitroNoise.connect(nf); nf.connect(nitroGain); nitroGain.connect(sfxBus); nitroNoise.start();
  }

  function noiseBuf(sec) {
    const b = ac.createBuffer(1, ac.sampleRate * sec, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  let _nb = null; const nb = () => (_nb ||= noiseBuf(1));

  function tone(freq, t, dur, type, vol, bus, glideTo, cutoff) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let last = o;
    if (cutoff) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(cutoff, t); f.frequency.exponentialRampToValueAtTime(cutoff * 0.25, t + dur); o.connect(f); last = f; }
    last.connect(g); g.connect(bus); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(t, dur, vol, bus, type, freq, q) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = nb(); f.type = type; f.frequency.value = freq; f.Q.value = q || 1;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(bus); s.start(t); s.stop(t + dur + 0.05);
  }

  // ---- music sequencer (16th-note grid, look-ahead scheduling) ----
  function schedule() {
    while (nextNote < ac.currentTime + 0.12) {
      const bar = Math.floor(step / 16) % 4, s = step % 16, t = nextNote;
      if (musicOn) {
        if (s % 4 === 0) { tone(150, t, 0.28, 'sine', 0.9, musicBus, 42); }               // kick
        if (s === 4 || s === 12) noise(t, 0.2, 0.35, musicBus, 'bandpass', 1900, 0.8);   // snare
        if (s % 2 === 1) noise(t, 0.05, 0.12, musicBus, 'highpass', 8000);              // hat
        if (s % 2 === 0) tone(hz(BASS[bar] + (s % 4 === 2 ? 12 : 0)), t, S16 * 1.8, 'sawtooth', 0.22, musicBus, 0, 900); // bass
        const ch = CHORDS[bar];
        tone(hz(ch[ARP[s]] + 12), t, S16 * 0.9, 'square', 0.05, musicBus, 0, 3200);     // arp
        if (s === 0) ch.forEach((n) => tone(hz(n), t, S16 * 15, 'sawtooth', 0.03, musicBus, 0, 1400)); // pad
      }
      nextNote += S16; step++;
    }
  }

  return {
    start() {
      init();
      if (ac.state === 'suspended') ac.resume();
      if (!started) { started = true; nextNote = ac.currentTime + 0.05; timer = setInterval(schedule, 25); }
    },
    get ready() { return !!ac; },
    toggleMusic() { musicOn = !musicOn; return musicOn; },
    engine(speedPct, nitro, on) {
      if (!ac) return;
      const t = ac.currentTime, f = 42 + speedPct * 120 + (nitro ? 30 : 0);
      engOsc1.frequency.setTargetAtTime(f, t, 0.05);
      engOsc2.frequency.setTargetAtTime(f * 2, t, 0.05);
      engFilter.frequency.setTargetAtTime(300 + speedPct * 1800 + (nitro ? 900 : 0), t, 0.08);
      engGain.gain.setTargetAtTime(on ? 0.05 + speedPct * 0.07 : 0, t, 0.1);
      nitroGain.gain.setTargetAtTime(nitro && on ? 0.22 : 0, t, 0.06);
    },
    pickup(combo) { if (!ac) return; const t = ac.currentTime, b = 1 + Math.min(combo, 8) * 0.06; tone(880 * b, t, 0.12, 'square', 0.12, sfxBus); tone(1320 * b, t + 0.06, 0.18, 'square', 0.1, sfxBus); },
    nearMiss() { if (!ac) return; const t = ac.currentTime; noise(t, 0.35, 0.5, sfxBus, 'bandpass', 900, 1.5); tone(600, t, 0.25, 'sawtooth', 0.06, sfxBus, 1400, 4000); },
    crash() { if (!ac) return; const t = ac.currentTime; noise(t, 0.5, 0.9, sfxBus, 'lowpass', 1400); tone(110, t, 0.4, 'square', 0.3, sfxBus, 40); },
    beep(go) { if (!ac) return; const t = ac.currentTime; tone(go ? 1320 : 660, t, go ? 0.5 : 0.18, 'square', 0.14, sfxBus); },
    checkpoint() { if (!ac) return; const t = ac.currentTime; [0, 4, 7, 12].forEach((n, i) => tone(hz(72 + n), t + i * 0.07, 0.25, 'square', 0.1, sfxBus)); },
    nitroKick() { if (!ac) return; noise(ac.currentTime, 0.6, 0.6, sfxBus, 'bandpass', 600, 0.6); },
    gameOver() { if (!ac) return; const t = ac.currentTime; [12, 7, 3, 0].forEach((n, i) => tone(hz(60 + n), t + i * 0.16, 0.4, 'sawtooth', 0.12, sfxBus, 0, 2200)); },
  };
})();
