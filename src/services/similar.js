const stop=new Set('the and for with from into their they them this that when where who his her its are was were has have had but not after before about more than then will would could one two new life young must finds find story world lives also she him you our out all through while over only very'.split(' '));
const values=value=>(Array.isArray(value)?value:[]).map(x=>typeof x==='object'?String(x.id??x.name??''):String(x).toLowerCase());
const identity=m=>`${m.type||'movie'}:${m.tmdbId??m.id}`;
function tokens(m){return new Set([m.titleEn||m.title||m.name||'',m.description||m.overview||'',...values(m.tags),...values(m.keywords)].join(' ').toLowerCase().match(/[a-zа-яё]{3,}/g)?.filter(w=>!stop.has(w))||[]);}
export function similarTitles(current,catalog,recommendations=[],limit=12){
 const enriched=new Map(recommendations.map(m=>[`${m.media_type||current.type||'movie'}:${m.id}`,m]));
 const all=catalog.filter(m=>identity(m)!==identity(current));
 const target=tokens(current),genres=new Set(values(current.genres||current.genre_ids));
 const frequency=new Map();for(const m of all)for(const word of tokens(m))frequency.set(word,(frequency.get(word)||0)+1);
 const ranked=all.map(m=>{
  const rec=enriched.get(identity(m)),terms=tokens(m),candidateGenres=values(m.genres||m.genre_ids||rec?.genre_ids);
  let score=0;
  for(const word of target)if(terms.has(word))score+=Math.log(1+all.length/(frequency.get(word)||1));
  for(const genre of candidateGenres)if(genres.has(genre))score+=7;
  const tags=new Set([...values(current.tags),...values(current.keywords)]);
  for(const tag of [...values(m.tags),...values(m.keywords)])if(tags.has(tag))score+=10;
  if(rec)score+=12;
  return {movie:m,score};
 });
 return ranked.sort((a,b)=>b.score-a.score||(b.movie.rating||0)-(a.movie.rating||0)).slice(0,limit).map(x=>x.movie);
}
