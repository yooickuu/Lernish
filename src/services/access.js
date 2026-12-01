export const PERIODS = [['week','Неделя'],['fortnight','2 недели'],['month','Месяц'],['halfyear','Полгода'],['year','Год']];
export function extendAccess(previous, period, now=Date.now()) {
  const base = new Date(Math.max(Number(previous)||0,now));
  if(period==='week'||period==='fortnight') return base.getTime()+(period==='week'?7:14)*86400000;
  const months={month:1,halfyear:6,year:12}[period];
  if(!months)throw Error('Неверный срок');
  const day=base.getUTCDate();base.setUTCDate(1);base.setUTCMonth(base.getUTCMonth()+months);
  const last=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,0)).getUTCDate();
  base.setUTCDate(Math.min(day,last));return base.getTime();
}
export function remaining(until,now=Date.now()) {
  const ms=Number(until)-now;
  if(!(ms>0))return 'Нет доступа';
  const days=Math.floor(ms/86400000),hours=Math.floor(ms%86400000/3600000),minutes=Math.ceil(ms%3600000/60000);
  return days?`${days} дн. ${hours} ч.`:hours?`${hours} ч. ${minutes} мин.`:`${minutes} мин.`;
}
