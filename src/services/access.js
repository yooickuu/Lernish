export const PERIODS = [['week','1 week'],['fortnight','2 weeks'],['month','1 month'],['halfyear','6 months'],['year','1 year']];
export function extendAccess(previous, period, now=Date.now()) {
  const base = new Date(Math.max(Number(previous)||0,now));
  if(period==='week'||period==='fortnight') return base.getTime()+(period==='week'?7:14)*86400000;
  const months={month:1,halfyear:6,year:12}[period];
  if(!months)throw Error('Invalid duration');
  const day=base.getUTCDate();base.setUTCDate(1);base.setUTCMonth(base.getUTCMonth()+months);
  const last=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,0)).getUTCDate();
  base.setUTCDate(Math.min(day,last));return base.getTime();
}
export function remaining(until,now=Date.now()) {
  const ms=Number(until)-now;
  if(!(ms>0))return 'No access';
  const days=Math.floor(ms/86400000),hours=Math.floor(ms%86400000/3600000),minutes=Math.ceil(ms%3600000/60000);
  return days?`${days}d ${hours}h`:hours?`${hours}h ${minutes}m`:`${minutes}m`;
}
