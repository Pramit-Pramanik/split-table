import { settle } from './split.mjs';

const $ = id => document.getElementById(id);
const INR = new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',maximumFractionDigits:2});
const money = cents => INR.format(Number(cents)/100);
const storeKey = 'split-table-v1';
const peopleForm=$('person-form'), expenseForm=$('expense-form');
let state = load();

function demo() {
  return {
    example:true,
    people:[{id:'asha',name:'Asha'},{id:'dev',name:'Dev'},{id:'noor',name:'Noor'}],
    expenses:[
      {payer:'asha',amount:'720.00',participants:['asha','dev','noor'],label:'Pizza'},
      {payer:'dev',amount:'150.00',participants:['dev','noor'],label:'Milkshakes'},
      {payer:'noor',amount:'90.00',participants:['asha','dev','noor'],label:'Delivery'}
    ]
  };
}
function load() {
  try {
    const raw=localStorage.getItem(storeKey);
    if (!raw) return demo();
    const saved=JSON.parse(raw);
    settle(saved.people,saved.expenses);
    return saved;
  } catch { return demo(); }
}
function save(status) {
  try { localStorage.setItem(storeKey,JSON.stringify(state)); }
  catch { status += ' Browser storage is unavailable; these changes may not survive reload.'; }
  $('status').textContent=status;
  render();
}
function make(tag,text,className) {
  const element=document.createElement(tag);
  if(text!=null) element.textContent=text;
  if(className) element.className=className;
  return element;
}
function empty(text) { return make('li',text,'muted'); }
function pair(a,b) {
  const item=make('li');
  item.append(make('span',a),make('strong',b));
  return item;
}
function amountCents(amount) {
  const match=/^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(amount);
  return match ? Number(match[1])*100+Number((match[2]||'').padEnd(2,'0')) : 0;
}
function render() {
  const {people,expenses,example}=state;
  const names=new Map(people.map(p=>[p.id,p.name]));
  const byName=id=>names.get(id) || 'Unknown person';
  const selected=$('payer').value;
  const oldIds=new Set([...$('participants').querySelectorAll('input')].map(input=>input.value));
  const oldChecked=new Set([...$('participants').querySelectorAll('input:checked')].map(input=>input.value));

  $('dataset').textContent=example?'Example entries are loaded. Clear the table to start fresh.':'';
  $('people').replaceChildren(...(people.length?people.map(p=>make('li',p.name)):[empty('Add someone to get started.')]));
  $('payer').replaceChildren(...(people.length?people.map(p=>new Option(p.name,p.id)):[new Option('Add someone first','')]));
  if (names.has(selected)) $('payer').value=selected;
  $('payer').disabled=!people.length;
  $('add-expense').disabled=!people.length;

  $('participants').replaceChildren(...(people.length?people.map(p=>{
    const label=make('label');
    const input=document.createElement('input');
    input.type='checkbox';input.name='participant';input.value=p.id;
    input.checked=!oldIds.has(p.id) || oldChecked.has(p.id);
    label.append(input,make('span',p.name));
    return label;
  }):[make('p','Add someone first.','muted')]));

  const {balances,transfers}=settle(people,expenses);
  $('total').textContent=money(expenses.reduce((sum,e)=>sum+amountCents(e.amount),0));
  $('transfers').replaceChildren(...(transfers.length?transfers.map(t=>pair(byName(t.from)+' pays '+byName(t.to),money(t.cents))):[empty(expenses.length?'Everyone is settled.':'Add an expense to see suggested payments.')]));
  $('balances').replaceChildren(...(balances.length?balances.map(b=>pair(byName(b.id),b.cents>0?'Gets '+money(b.cents):b.cents<0?'Owes '+money(-b.cents):'Settled')):[empty('No one added yet.')]));
  $('ledger').replaceChildren(...(expenses.length?expenses.map((e,index)=>{
    const item=make('li'), summary=make('div',e.label), side=make('div',null,'ledger-side');
    const who=e.participants.map(byName).join(', ');
    summary.append(make('small',byName(e.payer)+' paid · Shared by '+who));
    const remove=make('button','Remove','remove');
    remove.type='button';remove.setAttribute('aria-label','Remove expense: '+e.label);
    remove.addEventListener('click',()=>{
      state.expenses.splice(index,1);
      save('Removed '+e.label+'.');
      const remaining=$('ledger').querySelectorAll('button');
      if(remaining.length) remaining[Math.min(index,remaining.length-1)].focus(); else $('label').focus();
    });
    side.append(make('strong',money(amountCents(e.amount))),remove);
    item.append(summary,side);
    return item;
  }):[empty('No expenses yet.')]));
}
peopleForm.addEventListener('submit',event=>{
  event.preventDefault();
  const input=$('person-name'), name=input.value.trim(), error=$('person-error');
  error.textContent='';
  if(!name) { error.textContent='Enter a name.';input.focus();return; }
  if(state.people.some(p=>p.name.toLowerCase()===name.toLowerCase())) { error.textContent='That name is already at the table.';input.focus();return; }
  const id=globalThis.crypto?.randomUUID?.() || 'person-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  state.people.push({id,name});
  input.value='';
  save('Added '+name+'.');
  input.focus();
});
expenseForm.addEventListener('submit',event=>{
  event.preventDefault();
  const label=$('label').value.trim(), amount=$('amount').value.trim(), payer=$('payer').value;
  const checked=[...$('participants').querySelectorAll('input:checked')];
  const error=$('expense-error');
  error.textContent='';
  if(!label) { error.textContent='Enter an expense name.';$('label').focus();return; }
  if(!amountCents(amount)) { error.textContent='Enter a positive amount with up to two decimal places.';$('amount').focus();return; }
  if(!checked.length) {
    error.textContent='Choose at least one person to share this expense.';
    $('participants').querySelector('input')?.focus();
    return;
  }
  const entry={label,amount,payer,participants:checked.map(input=>input.value)};
  const expenses=[...state.expenses,entry];
  try { settle(state.people,expenses); }
  catch { error.textContent='This expense could not be split. Check the amount and the people selected.';return; }
  state.expenses=expenses;
  $('label').value='';$('amount').value='';
  for (const input of $('participants').querySelectorAll('input')) input.checked=true;
  save('Added '+label+' for '+money(amountCents(amount))+'.');
  $('label').focus();
});
function replaceState(next,status,warning) {
  if((state.people.length || state.expenses.length) && !confirm(warning)) return;
  state=next;
  peopleForm.reset();expenseForm.reset();
  $('person-error').textContent='';$('expense-error').textContent='';
  $('participants').replaceChildren();
  save(status);
  $('person-name').focus();
}
$('clear').addEventListener('click',()=>replaceState({example:false,people:[],expenses:[]},'Table cleared.','Clear all people and expenses from this browser?'));
$('demo').addEventListener('click',()=>replaceState(demo(),'Pizza example loaded.','Replace this table with the pizza example?'));
render();
