import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { askConfirm } from '../components/common/AppDialog';

// AYK-573 (the owner: «اخشى انه يعطي رسالة حفظ واذا خرجت ثم رجعت تجده لم يحفظ»): while a change on the page is
// not saved yet, leaving it asks first: closing the tab or reloading (the browser's own question), or following
// a link inside the site (the site's dialog: stay and save, or leave without saving).
export default function useLeaveGuard(pending) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => {
    const onUnload = event => { if (pendingRef.current()) { event.preventDefault(); event.returnValue = ''; } };
    const onClick = event => {
      if (!pendingRef.current() || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const link = event.target.closest?.('a[href]');
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return;
      event.preventDefault(); event.stopPropagation();
      askConfirm({ title: t('profile.unsaved_title'), message: t('profile.unsaved_message'), tone: 'danger',
        confirmText: t('profile.unsaved_leave'), cancelText: t('profile.unsaved_stay') })
        .then(leave => { if (leave) { pendingRef.current = () => false; navigate(`${url.pathname}${url.search}${url.hash}`); } });
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => { window.removeEventListener('beforeunload', onUnload); document.removeEventListener('click', onClick, true); };
  }, []);
}
