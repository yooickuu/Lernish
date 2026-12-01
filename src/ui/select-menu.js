// Styled, keyboard-accessible menus; the select remains only a data model.
export class SelectMenu {
  constructor(select, { upward = false } = {}) {
    this.select = select;
    this.root = document.createElement('div');
    this.root.className = `select-menu${upward ? ' select-menu--up' : ''}`;
    this.root.dataset.menu = '';
    this.trigger = document.createElement('button');
    this.trigger.type = 'button';
    this.trigger.className = 'select-menu-trigger';
    this.trigger.setAttribute('aria-haspopup', 'listbox');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('aria-label', select.getAttribute('aria-label') || 'Выбрать');
    this.list = document.createElement('div');
    this.list.className = 'select-menu-list hidden';
    this.list.id = `${select.id}-menu`;
    this.list.setAttribute('role', 'listbox');
    this.list.setAttribute('aria-label', select.getAttribute('aria-label') || 'Варианты');
    this.trigger.setAttribute('aria-controls', this.list.id);
    select.before(this.root);
    this.root.append(this.trigger, this.list, select);
    select.hidden = true;
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    this.trigger.addEventListener('click', () => this.isOpen ? this.close() : this.open());
    this.root.addEventListener('keydown', event => {
      if (!['ArrowDown','ArrowUp','Home','End','Escape','Tab',' '].includes(event.key)) return;
      event.stopPropagation();
      if(event.key === 'Tab') {this.close(false);return;}
      if(event.key === 'Escape') {event.preventDefault();this.close();return;}
      if(event.key === ' ') return;
      event.preventDefault();
      if(!this.isOpen) {this.open();return;}
      const items=[...this.list.querySelectorAll('button:not(:disabled)')];
      const index=items.indexOf(document.activeElement);
      const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;
      items[next]?.focus();
    });
    this.outside=event=>{if(!this.root.contains(event.target))this.close(false)};
    document.addEventListener('pointerdown',this.outside);
    select.addEventListener('change', () => this.sync());
    this.observer = new MutationObserver(() => this.sync());
    this.observer.observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','selected']});
    this.sync();
  }
  destroy(){this.observer.disconnect();document.removeEventListener('pointerdown',this.outside);}
  sync() {
    this.trigger.disabled = this.select.disabled || !this.select.options.length;
    this.trigger.textContent = this.select.selectedOptions[0]?.textContent || 'Загрузка…';
    this.list.replaceChildren();
    for(const option of this.select.options) {
      const button=document.createElement('button');
      button.type='button';button.className='select-menu-option';button.textContent=option.textContent;
      button.setAttribute('role','option');button.setAttribute('aria-selected',String(option.selected));
      button.disabled=option.disabled;button.tabIndex=option.selected?0:-1;
      button.addEventListener('click',()=>{this.select.value=option.value;this.select.dispatchEvent(new Event('change',{bubbles:true}));this.close();});
      this.list.append(button);
    }
  }
  open() {
    if(this.trigger.disabled)return;
    document.dispatchEvent(new CustomEvent('lernish-menu-open',{detail:this}));
    this.isOpen=true;this.list.classList.remove('hidden');this.trigger.setAttribute('aria-expanded','true');
    this.list.querySelector('[aria-selected="true"]')?.focus();
  }
  close(focus=true) {
    if(!this.isOpen)return;
    this.isOpen=false;this.list.classList.add('hidden');this.trigger.setAttribute('aria-expanded','false');
    if(focus)this.trigger.focus();
  }
}
