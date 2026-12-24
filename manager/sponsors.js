window.showSponsor = config => {
  document.getElementById('public-ad')?.remove();
  if(!config)return;
  const select = document.getElementById('public-competition');
  const content = document.getElementById('public-content');
  if(!select||!content)return;
  const box = document.createElement('aside');
  box.id='public-ad';box.setAttribute('aria-label','โฆษณา');
  box.style.cssText='display:none;margin:24px auto;text-align:center;width:100%;max-width:970px;color:#64748b;font-size:12px';
  const label = document.createElement('div');
  label.style.marginBottom='7px';
  label.textContent='โฆษณา';
  box.append(label);
  content.insertAdjacentElement(config.position==='bottom'?'afterend':'beforebegin',box);
    if(config.mode==='affiliate'){
      if(!config.image||!/^https:\/\//i.test(config.link))return;
      const url=new URL(config.image,location.href);
      if(!/^data:image\/(png|jpeg|webp);base64,/.test(config.image))return;
      label.textContent='โฆษณา · ผู้จัดทำอาจได้รับค่าคอมมิชชันจากการซื้อผ่านลิงก์นี้';
      const anchor=document.createElement('a'),img=new Image();
      anchor.href=config.link;anchor.target='_blank';anchor.rel='sponsored nofollow noopener noreferrer';
      img.alt=config.alt||'Sponsor';img.style.cssText='display:block;max-width:100%;height:auto;margin:auto;border-radius:12px';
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
      script.onload=()=>{if(box.isConnected)(window.adsbygoogle=window.adsbygoogle||[]).push({})};
      document.head.append(script);
    }else return;
  box.style.display='block';
};
