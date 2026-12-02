(() => {
  const back = document.querySelector('a.calendar-return');
  if (back) {
    const season = new URLSearchParams(location.search).get('season');
    if (['spring', 'summer', 'autumn', 'winter'].includes(season)) back.search = '?season=' + season;
    const from = document.referrer && new URL(document.referrer);
    if (from && from.origin === location.origin && ['/', '/home', '/home/', '/home/index.html'].includes(from.pathname) && history.length > 1) {
      back.addEventListener('click', event => {
        if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        history.back();
      });
    }
  }
  const previews = ['calendar', 'anniversaries', 'voice', 'upstairs', 'radio', 'cinema', 'else', 'admin'];
  document.addEventListener('home:action', event => {
    if (event.defaultPrevented) return;
    const { action, season } = event.detail ?? {};
    let route;
    if (action === 'chat') route = '/chat';
    else if (action === 'reading') route = '/chat?activity=reading';
    else if (action === 'wishes') route = '/wishstar';
    else if (action === 'album') route = '/home/album';
    else if (action === 'moments') route = '/home/moments';
    else if (action === 'heartbeat') route = '/home/heartbeat';
    else if (action === 'diary') route = '/home/feature.html?feature=calendar&tab=diary&season=autumn';
    else if (previews.includes(action)) {
      route = `/home/feature.html?feature=${action}`;
      if (action === 'calendar' && season === 'summer') route += '&season=summer';
    }
    if (route) {
      event.preventDefault();
      window.top.location.assign(route);
    }
  });
})();
