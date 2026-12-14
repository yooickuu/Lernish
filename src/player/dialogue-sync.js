// Compare speech-band energy before and after isolated dialogue starts.
// No audio is recorded or routed to the speakers by this analyser.
export function estimateShift(samples, cues) {
  const starts = cues.filter((c,i) => c.end-c.start >= .6 &&
    (!i || c.start-cues[i-1].end >= .6) && /[a-z]/i.test(c.en) && !/[♪\[]/.test(c.en))
    .map(c => Math.round(c.start*10))
    .filter(t => samples.has(t-36) && samples.has(t+36));
  if (starts.length < 12) return null;
  function best(group) {
    let score = 0, shift = 0;
    for (let d=-30; d<=30; d++) {
      const changes=[];
      for (const t of group) {
        let change=0;
        for (let j=1; j<=5; j++) change+=Math.max(-12,Math.min(12,samples.get(t+d+j-1)-samples.get(t+d-j)));
        if(Number.isFinite(change)) changes.push(change/5);
      }
      if(changes.length<group.length*.8)continue;
      const mean=changes.reduce((a,b)=>a+b,0)/changes.length;
      if(mean>score){score=mean;shift=d;}
    }
    return score>=4 ? shift : null;
  }
  const a=best(starts.filter((_,i)=>i%2===0)),b=best(starts.filter((_,i)=>i%2===1));
  if(a===null||b===null||Math.abs(a-b)>2)return null;
  return Math.abs(a+b)<8 ? 0 : Math.round((a+b)/2)/10;
}

export function monitorDialogue(player,signal) {
  const {video,playingMovie:movie}=player;
  if(!movie||movie.type==='tv'||![12,8587,420818,872585].includes(Number(movie.tmdbId))||
      player.subtitleOffset||!video.captureStream||!window.AudioContext)return;
  let context,stream,timer;
  function stop(){
    clearInterval(timer);
    stream?.getTracks().forEach(t=>t.stop());
    if(context&&context.state!=='closed')context.close().catch(()=>{});
    signal.removeEventListener('abort',stop);
  }
  try{
    stream=video.captureStream();
    if(!stream.getAudioTracks().length)return stop();
    stream.getVideoTracks().forEach(t=>t.stop());
    context=new AudioContext();
    const analyser=context.createAnalyser();
    analyser.fftSize=1024;
    analyser.smoothingTimeConstant=0;
    context.createMediaStreamSource(stream).connect(analyser);
    const bins=new Float32Array(analyser.frequencyBinCount);
    const samples=new Map();
    const step=context.sampleRate/analyser.fftSize;
    let nextCheck=300;
    timer=setInterval(()=>{
      if(player.manualSync||player.subtitleOffset||video.ended||samples.size>=1800||context.state!=='running')return stop();
      if(video.seeking||video.paused||video.readyState<3||!player.cues.length)return;
      const t=Math.round(video.currentTime*10);
      if(samples.has(t))return;
      analyser.getFloatFrequencyData(bins);
      let peak=-100;
      for(let i=Math.ceil(300/step);i<Math.min(bins.length,3400/step);i++)peak=Math.max(peak,bins[i]);
      samples.set(t,peak);
      if(samples.size<nextCheck)return;
      nextCheck+=100;
      const shift=estimateShift(samples,player.cues);
      if(shift===null)return;
      player.dialogueShift=shift;
      stop();
    },50);
    signal.addEventListener('abort',stop,{once:true});
  }catch{stop();}
}
