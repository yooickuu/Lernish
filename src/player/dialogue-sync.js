// Compare speech-band energy before and after isolated dialogue starts.
// No audio is recorded or routed to the speakers by this analyser.
export function estimateShift(samples, cues) {
  const starts = cues.filter((c,i) => c.end-c.start >= .6 &&
    (!i || c.start-cues[i-1].end >= .6) && /[a-z]/i.test(c.en) && !/[♪\[]/.test(c.en))
    .map(c => Math.round(c.start*10))
    .filter(t => samples.has(t-86) && samples.has(t+86));
  if (starts.length < 12) return null;
  function best(group) {
    let score = 0, shift = 0;
    const scores=[];
    for (let d=-80; d<=80; d++) {
      const changes=[];
      for (const t of group) {
        let change=0;
        for (let j=1; j<=5; j++) change+=Math.max(-12,Math.min(12,samples.get(t+d+j-1)-samples.get(t+d-j)));
        if(Number.isFinite(change)) changes.push(change/5);
      }
      if(changes.length<group.length*.8)continue;
      const mean=changes.reduce((a,b)=>a+b,0)/changes.length;
      scores.push({d,mean});
      if(mean>score){score=mean;shift=d;}
    }
    // Reject broad or competing peaks (music, effects and repeated beats).
    if(scores.some(x=>Math.abs(x.d-shift)>5&&x.mean>score-1))return null;
    return score>=4 ? shift : null;
  }
  const a=best(starts.filter((_,i)=>i%2===0)),b=best(starts.filter((_,i)=>i%2===1));
  if(a===null||b===null||Math.abs(a-b)>2)return null;
  return Math.abs(a+b)<8 ? 0 : Math.round((a+b)/2)/10;
}

export function monitorDialogue(player,signal) {
  const {video,playingMovie:movie}=player;
  const capture=video.captureStream||video.mozCaptureStream;
  if(!movie||player.manualSync||player.subtitleOffset||!capture||!window.AudioContext)return;
  let context,stream,timer;
  function stop(){
    clearInterval(timer);
    stream?.getTracks().forEach(t=>t.stop());
    if(context&&context.state!=='closed')context.close().catch(()=>{});
    signal.removeEventListener('abort',stop);
  }
  try{
    stream=capture.call(video);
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
    let nextCheck=400,track=null,previousTime=null;
    const started=performance.now();
    timer=setInterval(()=>{
      if(player.manualSync||player.subtitleOffset||video.ended||performance.now()-started>300000||context.state!=='running')return stop();
      if(video.seeking||video.paused||video.readyState<3||!player.cues.length)return;
      const t=Math.round(video.currentTime*10);
      if(track!==player.cues||Math.abs(t-(previousTime??t))>15){
        samples.clear();
        nextCheck=400;
        track=player.cues;
      }
      previousTime=t;
      if(samples.has(t))return;
      analyser.getFloatFrequencyData(bins);
      let peak=-100;
      for(let i=Math.ceil(300/step);i<Math.min(bins.length,3400/step);i++)peak=Math.max(peak,bins[i]);
      samples.set(t,peak);
      if(samples.size>1800){samples.delete(samples.keys().next().value);nextCheck--;}
      if(samples.size<nextCheck)return;
      nextCheck+=150;
      const shift=estimateShift(samples,player.cues);
      if(shift===null)return;
      if(player.embeddedTrack && Math.abs(shift)<.7)return stop();
      player.dialogueShift=shift;
      stop();
    },50);
    signal.addEventListener('abort',stop,{once:true});
  }catch{stop();}
}
