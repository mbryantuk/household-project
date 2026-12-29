import { useCallback } from 'react';
import { Box } from '@mui/joy';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useHousehold } from '../context/HouseholdContext';
import FloatingCalculator from '../components/FloatingCalculator';
import FloatingCalendar from '../components/FloatingCalendar';
import FloatingSavings from '../components/FloatingSavings';
import FloatingInvestments from '../components/FloatingInvestments';
import FloatingPensions from '../components/FloatingPensions';
import PostItNote from '../components/PostItNote';

// Standalone render targets for the UtilityBar "pop out" buttons. Each opens a
// small window (window.open) at one of these URLs; previously no routes existed,
// so the SPA fallback served index.html and React Router rendered an empty
// layout → a blank popup. Each wrapper renders the matching floating widget in
// isPopout mode (fills the window, no drag) and closes the window on dismiss.

const closeWindow = () => window.close();

const PopoutFrame = ({ children }) => (
  <Box sx={{ height: '100dvh', width: '100%', overflow: 'hidden' }}>{children}</Box>
);

export function CalculatorPopout() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return (
    <PopoutFrame>
      <FloatingCalculator isPopout onClose={closeWindow} />
    </PopoutFrame>
  );
}

export function NotePopout() {
  const { isAuthenticated, user, setUser, api } = useAuth();
  // PostItNote persists sticky notes through onUpdateProfile, which is not part
  // of any context available here — mirror AppInner's handleUpdateProfile.
  const handleUpdateProfile = useCallback(
    async (updates) => {
      setUser((prev) => ({ ...prev, ...updates }));
      await api.put('/auth/profile', updates);
    },
    [api, setUser]
  );
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return (
    <PopoutFrame>
      <PostItNote
        isPopout
        user={user}
        onUpdateProfile={handleUpdateProfile}
        onClose={closeWindow}
      />
    </PopoutFrame>
  );
}

export function SavingsPopout() {
  const { isAuthenticated } = useAuth();
  const { api, householdId } = useHousehold();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return (
    <PopoutFrame>
      <FloatingSavings isPopout api={api} householdId={householdId} onClose={closeWindow} />
    </PopoutFrame>
  );
}

export function InvestmentsPopout() {
  const { isAuthenticated } = useAuth();
  const { api, householdId } = useHousehold();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return (
    <PopoutFrame>
      <FloatingInvestments isPopout api={api} householdId={householdId} onClose={closeWindow} />
    </PopoutFrame>
  );
}

export function PensionsPopout() {
  const { isAuthenticated } = useAuth();
  const { api, householdId } = useHousehold();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return (
    <PopoutFrame>
      <FloatingPensions isPopout api={api} householdId={householdId} onClose={closeWindow} />
    </PopoutFrame>
  );
}

export function CalendarPopout() {
  const { isAuthenticated } = useAuth();
  const { dates } = useHousehold();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return (
    <PopoutFrame>
      <FloatingCalendar isPopout dates={dates} onClose={closeWindow} />
    </PopoutFrame>
  );
}
