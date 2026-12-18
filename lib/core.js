import crypto from 'node:crypto';
import {sanitize, validateProgress, blankState} from './progress.js';
const products={gold:{name:'BLACKOUT — чёрный костюм',price:50},neon:{name:'BLACKOUT / CRUSHER',price:99},robot:{name:'BLACKOUT / DRONE',price:149},factory_blackout:{name:'BLACKOUT / FACTORY',price:249},vip:{name:'VIP — 30 дней',price:299}};
const worldDefs=[['Автосвалка',50],['Электронная свалка',150],['Золотое хранилище',300],['Космическая станция',500],['CYBER CITY',750],['INFERNO WORLD',1000],['FROZEN PLANET',1500],['THE VOID',2500]];
worldDefs.forEach(([name,price],i)=>products['world_'+(i+1)]={name:'Мир: '+name,price});
const DAY=86400000, SEASON=30*DAY, currentSeason=()=>Math.floor(Date.now()/SEASON), weekId=()=>Math.floor((Date.now()+3*DAY)/(7*DAY));
const boostDefs=[['boost_x2','Доход ×2',30,5],['boost_x5','Доход ×5',75,5],['boost_bag','Бездонный рюкзак',50,5],['boost_magnet','Супермагнит',60,5],['boost_robot','Роботы ×3',80,10],['boost_x10','Доход ×10',200,10]];
for(const [id,name,price,min] of boostDefs)products[id]={name:name+' — '+min+' мин',price,boost:min*60000};
function product(id){if(typeof id!=='string')return null;if(Object.hasOwn(products,id))return products[id];if(id==='pass_'+currentSeason()&&(currentSeason()+1)*SEASON-Date.now()>=DAY)return {name:'CRUSH PASS · сезон '+currentSeason(),price:299,pass:true};return null}
const upgradeDefs={tool:['Инструмент',6],bag:['Рюкзак',12],speed:['Скорость',7],crusher:['Дробилка',10],bot:['Робот-сборщик',10]};
for(const [k,[name,max]] of Object.entries(upgradeDefs))products['upgrade_'+k]={name:name+' — +1 уровень',price:15,upgrade:k,max};

export const emptyDB=()=>({orders:{},users:{},charges:{},profiles:{},clans:{},saves:{}});
export function makeCore(db,config,defer){
const {token,appUrl,support,botUsername,paymentsEnabled}=config;
const persist=()=>{}; // atomic persistence is owned by store.transact
for(const k of Object.keys(emptyDB()))db[k]??={};
function user(id){const a=db.users[id]??={owned:[],vipUntil:0,upgrades:{}};a.upgrades??={};a.boosts??={};return a}
function progressTier(p={}){p=p||{};return p.world>=6||p.lifetime>=250e6||p.prestige>=3||p.levels>=30||p.robots>=8?3:p.world>=3||p.lifetime>=250000||p.prestige>=1||p.levels>=15||p.robots>=4?2:1}
function syncBoostTier(id,a,p={}){p=p||{};const known={};const ownedWorld=Math.max(0,...a.owned.map(x=>/^world_[1-8]$/.test(x)?Number(x.slice(6)):0));const paidLevels=Object.values(a.upgrades).reduce((sum,v)=>sum+(Number(v)||0),0);const next=Math.max(a.boostTier||1,n(p.peak,3),progressTier({world:Math.max(ownedWorld,n(p.world,8),n(known.world,8)),lifetime:Math.max(n(p.lifetime,1e18),n(known.lifetime,1e18)),prestige:Math.max(n(p.prestige,1000),n(known.prestige,1000)),levels:Math.max(paidLevels,n(p.levels,45)),robots:Math.max(a.upgrades.bot||0,n(p.robots,10),n(known.robots,10))}));if(a.boostTier!==next){a.boostTier=next;persist()}return next}
function available(a,id,base=0){const p=product(id);if(!p)return false;if(p.boost)return !(a.boosts[id]>Date.now());if(p.upgrade)return Number.isSafeInteger(base)&&base>=0&&base+(a.upgrades[p.upgrade]||0)<p.max;return id==='vip'?a.vipUntil<=Date.now():!a.owned.includes(id)}
function auth(raw){if(!token||typeof raw!=='string'||raw.length>10000)throw Error('Авторизация Telegram недоступна');const p=new URLSearchParams(raw);const hash=p.get('hash');if(!hash||!/^[a-f0-9]{64}$/i.test(hash))throw Error('Неверная подпись');p.delete('hash');if(new Set([...p.keys()]).size!==[...p.keys()].length)throw Error('Неверные данные');const check=[...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');const key=crypto.createHmac('sha256','WebAppData').update(token).digest();const calc=crypto.createHmac('sha256',key).update(check).digest();if(!crypto.timingSafeEqual(calc,Buffer.from(hash,'hex')))throw Error('Неверная подпись');const ts=Number(p.get('auth_date'));if(!Number.isFinite(ts)||Date.now()/1000-ts>86400||ts>Date.now()/1000+60)throw Error('Сессия истекла, откройте приложение заново');const u=JSON.parse(p.get('user')||'null');if(!Number.isSafeInteger(u?.id)||u.id<=0)throw Error('Пользователь не найден');return String(u.id)}
function valid(order,from,amount,currency){return order&&order.user===String(from)&&order.price===amount&&currency==='XTR'&&!order.paid&&Date.now()-order.created<86400000&&available(user(order.user),order.product,products[order.product]?.upgrade?(db.saves[order.user]?.state.up[products[order.product].upgrade]||0):0)&&(!products[order.product]?.boost||order.checkout||order.price===products[order.product].price*syncBoostTier(order.user,user(order.user),cloudProgress(order.user)))}

async function update(u) {
    if (u.pre_checkout_query) {
        let q = u.pre_checkout_query,
            o = db.orders[q.invoice_payload],
            ok = paymentsEnabled && !!valid(o, q.from.id, q.total_amount, q.currency);

        if (ok && Object.values(db.orders).some(x => x !== o && x.user === o.user && x.product === o.product && x.checkout && !x.paid && Date.now() - x.created < DAY)) ok = false;
        if (ok && o.checkout && o.checkout !== q.id) ok = false;

        if (ok) {
            o.checkout = q.id;
            persist();
        }

        defer('answerPreCheckoutQuery', {
            pre_checkout_query_id: q.id,
            ok,
            ...(!ok ? {error_message: 'Заказ недоступен. Создайте новый счёт.'} : {})
        });
        return;
    }

    let m = u.message;
    if (!m) return;

    if (m.successful_payment) {
        let p = m.successful_payment,
            o = db.orders[p.invoice_payload],
            cid = p.telegram_payment_charge_id;

        if (db.charges[cid]) return;

        if (!o || o.user !== String(m.from.id) || o.price !== p.total_amount || p.currency !== 'XTR' || o.paid) {
            console.error('Unmatched payment', cid);
            throw Error('Unmatched payment: manual review required');
        }

        let a = user(o.user);

        if (products[o.product]?.upgrade) {
            const k = products[o.product].upgrade;
            a.upgrades[k] = (a.upgrades[k] || 0) + 1;
        } else if (products[o.product]?.boost) {
            a.boosts[o.product] = Date.now() + products[o.product].boost;
            o.boostUntil = a.boosts[o.product];
        } else if (o.product === 'vip') {
            a.vipUntil = Math.max(Date.now(), a.vipUntil) + 30 * 86400000;
        } else if (!a.owned.includes(o.product)) {
            a.owned.push(o.product);
        }

        syncBoostTier(o.user, a, cloudProgress(o.user));
        o.paid = true;
        o.charge = cid;

        db.charges[cid] = {
            user: o.user,
            product: o.product,
            payload: p.invoice_payload,
            amount: p.total_amount,
            date: Date.now(),
            boostUntil: o.boostUntil || 0
        };

        persist();
        return;
    }

    if (m.refunded_payment) {
        let p = m.refunded_payment,
            c = db.charges[p.telegram_payment_charge_id];

        if (c && !c.refunded) {
            c.refunded = true;
            let a = user(c.user);

            if (products[c.product]?.upgrade) {
                const k = products[c.product].upgrade;
                a.upgrades[k] = Math.max(0, (a.upgrades[k] || 0) - 1);
            } else if (products[c.product]?.boost) {
                a.boosts[c.product] = Math.max(0, ...Object.values(db.charges).filter(x => x.user === c.user && x.product === c.product && !x.refunded).map(x => x.boostUntil || 0));
            } else if (c.product === 'vip') {
                a.vipUntil = Math.max(0, a.vipUntil - 30 * 86400000);
            } else {
                a.owned = a.owned.filter(x => x !== c.product);
            }

            persist();
        }
        return;
    }

    if (/^\/start(?:\s|$)/.test(m.text || '')) {
        const ref = (m.text || '').match(/^\/start\s+ref_([A-Z0-9]{8})$/);

        if (ref && m.from?.id) {
            try {
                setReferral(profile(String(m.from.id)), ref[1]);
                persist();
            } catch {}
        }

        defer('sendMessage', {
            chat_id: m.chat.id,
            parse_mode: 'HTML',
            text: '<b>💸 CRUSH A BILLION</b>\n\nТвой завод. Твои правила.\n\n⚙️ Прокачивай производство\n💸 Зарабатывай миллиарды\n🌍 Открывай новые миры\n💎 Собирай редкие предметы\n🏆 Борись за топ рейтинга\n\n<b>Начни с нуля. Забери свой миллиард.</b>',
            ...(appUrl ? {
                reply_markup: {
                    inline_keyboard: [[{
                        text: '🎮 ИГРАТЬ',
                        web_app: {url: appUrl}
                    }]]
                }
            } : {})
        });
        return;
    }

    if (/^\/paysupport(?:\s|$)/.test(m.text || '')) {
        defer('sendMessage', {
            chat_id: m.chat.id,
            text: 'Поддержка покупок: ' + support + ' Укажите номер транзакции и описание проблемы.'
        });
    }
}

// Beta social layer. Only opt-in anonymous profiles are public; client-reported stats are unverified.
db.profiles??={};db.clans??={};
function newCode(){let code;do{code=crypto.randomBytes(4).toString('hex').toUpperCase()}while(Object.values(db.profiles).some(p=>p.code===code)||Object.hasOwn(db.clans,code));return code}
function profile(id){if(!Object.hasOwn(db.profiles,id)){const code=newCode();db.profiles[id]={code,name:'CRUSHER '+code.slice(0,4),visible:false,stats:{total:0,lifetime:0,weekly:0,world:0,prestige:0,robots:0,crusher:0,relics:0,skin:'DEFAULT'},week:weekId(),friends:[],clan:null,ref:null}}return db.profiles[id]}
function codeProfile(code){return Object.values(db.profiles).find(p=>p.code===String(code).toUpperCase())}
function setReferral(p,code){if(p.ref||p.stats.total>=100)throw Error('Реферальный код уже недоступен');let ref=codeProfile(code);if(!ref||ref===p||ref.ref===p.code)throw Error('Неверный код приглашения');p.ref=ref.code}
function n(v,max){return Math.max(0,Math.min(max,Number.isFinite(v)?Math.floor(v):0))}
function view(p){return {code:p.code,name:p.name,...p.stats,weekly:p.week===weekId()?p.stats.weekly:0}}
function clanView(c){let members=Object.values(db.profiles).filter(p=>p.clan===c.code&&p.visible);return {code:c.code,name:c.name,members:members.length,weekly:members.reduce((a,p)=>a+view(p).weekly,0)}}
function social(id,b){let p=profile(id),a=b.action;switch(a){case 'publish':{let s=publicStats(id);p.visible=true;p.stats={total:n(s.total,1e15),lifetime:n(s.lifetime,1e18),weekly:n(s.weekly,1e15),world:n(s.world,8),prestige:n(s.prestige,1000),robots:n(s.robots,10),crusher:n(s.crusher,10),relics:n(s.relics,4),crusherBlack:s.crusherBlack===true,robotBlack:s.robotBlack===true,roomBlack:s.roomBlack===true&&user(id).owned.includes('factory_blackout'),skin:['BLACKOUT','SEASON GOLD','DEFAULT'].includes(s.skin)?s.skin:'DEFAULT'};p.week=weekId();break}case 'hide':p.visible=false;p.clan=null;break;case 'list':break;case 'refer':setReferral(p,b.code);break;case 'friend':{const f=codeProfile(b.code);if(!f||!f.visible||f===p)throw Error('Публичный профиль не найден');if(!p.friends.includes(f.code)){if(p.friends.length>=100)throw Error('Лимит друзей');p.friends.push(f.code)}break}case 'createClan':{if(!p.visible)throw Error('Сначала включи публичный профиль');if(p.clan)throw Error('Сначала покинь свой клан');const name=String(b.name||'').trim().replace(/[\x00-\x1f\x7f]/g,'');if(name.length<2||name.length>24)throw Error('Название: 2–24 символа');const code=newCode();db.clans[code]={code,name};p.clan=code;break}case 'joinClan':{if(!p.visible)throw Error('Сначала включи публичный профиль');if(p.clan)throw Error('Сначала покинь свой клан');const code=String(b.code||'').toUpperCase(),c=Object.hasOwn(db.clans,code)?db.clans[code]:null;if(!c||!clanView(c).members)throw Error('Клан не найден');if(clanView(c).members>=30)throw Error('Клан заполнен');p.clan=code;break}case 'leave':p.clan=null;break;default:throw Error('Неизвестное действие')}
const all=Object.values(db.profiles).filter(x=>x.visible).map(view),clans=Object.values(db.clans).map(clanView).filter(c=>c.members).sort((a,b)=>b.weekly-a.weekly).slice(0,20);const botName=String(botUsername||'').replace(/^@/,'');persist();return {code:p.code,visible:p.visible,invite:/^[A-Za-z0-9_]{5,32}$/.test(botName)?'https://t.me/'+botName+'?start=ref_'+p.code:null,referralOpen:!p.ref&&p.stats.total<100,activeRefs:Object.values(db.profiles).filter(f=>f.ref===p.code&&f.stats.total>=100).length,friends:p.friends.map(codeProfile).filter(f=>f?.visible).map(view),leader:[...all].sort((a,b)=>b.lifetime-a.lifetime).slice(0,20),weekly:[...all].sort((a,b)=>b.weekly-a.weekly).slice(0,20),clan:p.clan&&db.clans[p.clan]?clanView(db.clans[p.clan]):null,clans};}


function cloudProgress(id){const s=db.saves[id]?.state||blankState();const a=user(id);return {world:Math.max(...s.cashWorlds,0),lifetime:s.lifetime,prestige:s.prestige,levels:Object.keys(upgradeDefs).reduce((v,k)=>v+Math.min(upgradeDefs[k][1],s.up[k]+(a.upgrades[k]||0)),0),robots:s.up.bot+(a.upgrades.bot||0)};}
function publicStats(id){const s=db.saves[id]?.state||blankState(),a=user(id);return {total:s.total,lifetime:s.lifetime,weekly:s.weekly?.id===weekId()?s.weekly.items:0,world:s.world,prestige:s.prestige,robots:Math.min(10,s.up.bot+(a.upgrades.bot||0)),crusher:Math.min(10,s.up.crusher+(a.upgrades.crusher||0)),relics:Object.values(s.journal||{}).filter(x=>x>0).length,crusherBlack:s.selected.includes('neon')&&a.owned.includes('neon'),robotBlack:s.selected.includes('robot')&&a.owned.includes('robot'),roomBlack:s.selected.includes('factory_blackout'),skin:s.selected.includes('gold')&&a.owned.includes('gold')?'BLACKOUT':s.passSkin!=null&&a.owned.includes('pass_'+s.passSkin)?'SEASON GOLD':'DEFAULT'};}
const result=(status,body)=>({status,body});
async function route(path,b){
if(path==='webhook'){await update(b);return result(200,{ok:true});}
let id;try{id=auth(b.initData)}catch(e){return result(401,{error:e.message})}
const a=user(id),tier=syncBoostTier(id,a,cloudProgress(id));
if(path==='me')return result(200,{...a,paymentsEnabled});
if(path==='load'){if(!db.saves[id])db.saves[id]={rev:0,state:blankState(),updatedAt:Date.now()};return result(200,db.saves[id]);}
if(path==='save'){
 const old=db.saves[id];if(!old||b.rev!==old.rev)return result(409,{error:'Сохранение изменилось на другом устройстве. Открой игру заново.'});
 try{const state=sanitize(b.state,a);validateProgress(old,state,a);db.saves[id]={rev:old.rev+1,state,updatedAt:Date.now()};syncBoostTier(id,a,cloudProgress(id));return result(200,{rev:old.rev+1,boostTier:a.boostTier});}catch(e){return result(422,{error:e.message});}
}
if(path==='social'){try{return result(200,social(id,b))}catch(e){return result(400,{error:e.message})}}
if(path!=='invoice')return result(404,{error:'Не найдено'});
if(!paymentsEnabled)return result(503,{error:'Покупки временно отключены администратором'});
let p=product(b.product);if(!p)return result(400,{error:'Товар не найден'});
if(p.boost){if(b.boostTier!==tier)return result(409,{error:'Цена изменилась. Обнови магазин.',boostTier:tier});p={...p,price:p.price*tier};}
let baseLevel=p.upgrade?(db.saves[id]?.state.up[p.upgrade]||0):0;
if(!available(a,b.product,baseLevel))return result(409,{error:'Товар уже куплен или максимальный уровень'});
const pending=Object.entries(db.orders).find(([,o])=>o.user===id&&o.product===b.product&&!o.paid&&Date.now()-o.created<DAY&& (o.checkout||o.price===p.price));
if(pending){const [payload,o]=pending;if(o.checkout)return result(409,{error:'Платёж уже обрабатывается. Если он не завершится, обратись в поддержку.'});if(o.url)return result(200,{url:o.url});if(Date.now()-o.created<20000)return result(409,{error:'Счёт создаётся. Повтори через несколько секунд.'});delete db.orders[payload];}
const payload=crypto.randomUUID();db.orders[payload]={user:id,product:b.product,price:p.price,baseLevel,created:Date.now(),paid:false};
return {status:200,invoice:{payload,title:p.name,description:'Цифровой товар CRUSH A BILLION',provider_token:'',currency:'XTR',prices:[{label:p.name,amount:p.price}]}};
}
return {route,auth};
}
