import { Outlet } from 'react-router-dom';
import { Box, Link } from '@mui/joy';
import NetworkStatusBanner from '../components/ui/NetworkStatusBanner';

import { useUI } from '../context/UIContext';

export default function RootLayout({ context }) {
  const { showUndoableNotification } = useUI();
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100vh',
        bgcolor: 'background.body',
      }}
    >
      <NetworkStatusBanner />
      <Link
        href="#main-content"
        sx={{
          position: 'absolute',
          left: -10000,
          top: 'auto',
          width: 1,
          height: 1,
          overflow: 'hidden',
          '&:focus': {
            position: 'fixed',
            top: 16,
            left: 16,
            zIndex: 10000,
            width: 'auto',
            height: 'auto',
            bgcolor: 'primary.solidBg',
            color: 'primary.solidColor',
            p: 2,
            borderRadius: 'md',
            boxShadow: 'lg',
          },
        }}
      >
        Skip to main content
      </Link>
      {/* Plain wrapper, NOT a <main>: HouseholdLayout (and any future child layout)
          renders the single <main id="main-content">, so the skip-link has one
          unambiguous target and there are no nested/duplicate main landmarks.
          Layout is unchanged from before (flexGrow:1 flex item); only the tag/id dropped. */}
      <Box sx={{ flexGrow: 1 }}>
        <Outlet context={{ ...context, showUndoableNotification }} />
      </Box>
    </Box>
  );
}
