// ตั้งค่าเฉพาะหน้าสาธารณะ โหมด off, affiliate หรือ adsense
(() => {
  const config = {
    competition: '514dbafa-430d-4398-961f-7953e42381f2',
    mode: 'off',
    position: 'top', // top หรือ bottom
    image: '', // เช่น ./sponsor.jpg
    link: '', // ลิงก์ Affiliate แบบ https
    alt: 'แบนเนอร์ผู้สนับสนุน',
    client: '', // ca-pub- ตามด้วยเลข 16 หลัก
    slot: '' // รหัสหน่วยโฆษณา
  };
  const select = document.getElementById('public-competition');
  const content = document.getElementById('public-content');
  const preview = new URLSearchParams(location.search).get('previewAd')==='1';
  if (!select || !content || (!preview && config.mode==='off')) return;
  const box = document.createElement('aside');
  box.setAttribute('aria-label','โฆษณา');
  box.style.cssText='display:none;margin:24px auto;text-align:center;width:100%;max-width:970px;color:#64748b;font-size:12px';
  const label = document.createElement('div');
  label.style.marginBottom='7px';
  label.textContent='โฆษณา';
  box.append(label);
  content.insertAdjacentElement(config.position==='bottom'?'afterend':'beforebegin',box);
  let started=false;
  function sync(){
    const visible=select.value===config.competition;
    box.style.display=visible&&started?'block':'none';
    if(!visible||started)return;
    if(preview){
      label.textContent='ตัวอย่างพื้นที่โฆษณา';
      const sample=document.createElement('div');
      sample.style.cssText='border-radius:14px;background:linear-gradient(115deg,#10263c,#09685e);color:white;padding:25px 10px;font-size:clamp(16px,3vw,24px);font-weight:bold';
      sample.textContent='พื้นที่สำหรับผู้สนับสนุนการแข่งขัน';
      box.append(sample);
    }else if(config.mode==='affiliate'){
      if(!config.image||!/^https:\/\//i.test(config.link))return;
      const url=new URL(config.image,location.href);
      if(url.protocol!=='https:'&&url.origin!==location.origin)return;
      label.textContent='โฆษณา · ผู้จัดทำอาจได้รับค่าคอมมิชชันจากการซื้อผ่านลิงก์นี้';
      const anchor=document.createElement('a'),img=new Image();
      anchor.href=config.link;anchor.target='_blank';anchor.rel='sponsored nofollow noopener noreferrer';
      img.alt=config.alt;img.style.cssText='display:block;max-width:100%;height:auto;margin:auto;border-radius:12px';
      img.onerror=()=>box.remove();
      img.src=url.href;anchor.append(img);box.append(anchor);
    }else if(config.mode==='adsense'){
      if(!/^ca-pub-\d{16}$/.test(config.client)||!/^\d+$/.test(config.slot))return;
      const ad=document.createElement('ins');
      ad.className='adsbygoogle';ad.style.display='block';
      Object.assign(ad.dataset,{adClient:config.client,adSlot:config.slot,adFormat:'auto',fullWidthResponsive:'true'});
      box.append(ad);
      const script=document.createElement('script');
      script.async=true;script.crossOrigin='anonymous';
      script.src='https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='+config.client;
      script.onerror=()=>box.remove();
      script.onload=()=>{if(select.value===config.competition)(window.adsbygoogle=window.adsbygoogle||[]).push({})};
      document.head.append(script);
    }else return;
    started=true;box.style.display='block';
  }
  select.addEventListener('change',sync);
  new MutationObserver(sync).observe(select,{childList:true});
  sync();
})();
