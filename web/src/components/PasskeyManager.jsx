import { useState, useEffect, useCallback } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import {
  Box,
  Typography,
  Button,
  Stack,
  Sheet,
  List,
  ListItem,
  ListItemContent,
  ListItemDecorator,
  IconButton,
  Chip,
  Modal,
  ModalDialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Input,
  FormControl,
  FormLabel,
} from '@mui/joy';
import Fingerprint from '@mui/icons-material/Fingerprint';
import Delete from '@mui/icons-material/Delete';
import Add from '@mui/icons-material/Add';
import Edit from '@mui/icons-material/Edit';
import { useUI } from '../context/UIContext';

export default function PasskeyManager({ api, showNotification }) {
  const { confirmAction } = useUI();
  const [passkeys, setPasskeys] = useState([]);
  const [loading, setLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameName, setRenameName] = useState('');

  const fetchPasskeys = useCallback(async () => {
    try {
      const res = await api.get('/passkeys');
      setPasskeys(res.data);
    } catch (err) {
      console.error('Failed to fetch passkeys', err);
    }
  }, [api]);

  useEffect(() => {
    fetchPasskeys();
  }, [api, fetchPasskeys]);

  const handleRegister = async () => {
    setAddOpen(false);
    setLoading(true);
    try {
      // 1. Get options from server
      const optionsRes = await api.get('/passkeys/register/options');
      const options = optionsRes.data;

      // 2. Start registration with browser
      const attestation = await startRegistration({ optionsJSON: options });

      // 3. Verify with server (carry the optional user-assigned name)
      await api.post('/passkeys/register/verify', { ...attestation, name: newName.trim() });

      showNotification('Passkey added successfully!', 'success');
      fetchPasskeys();
    } catch (err) {
      console.error(err);
      showNotification(
        err.response?.data?.error || err.message || 'Passkey registration failed.',
        'danger'
      );
    } finally {
      setLoading(false);
      setNewName('');
    }
  };

  const handleRename = async () => {
    if (!renameTarget) return;
    const trimmed = renameName.trim();
    if (!trimmed) {
      showNotification('Name is required.', 'warning');
      return;
    }
    try {
      await api.patch(`/passkeys/${renameTarget.id}`, { name: trimmed });
      showNotification('Passkey renamed.', 'success');
      setRenameTarget(null);
      fetchPasskeys();
    } catch {
      showNotification('Failed to rename passkey.', 'danger');
    }
  };

  const handleDelete = (id) => {
    confirmAction(
      'Remove Passkey',
      "Remove this passkey? You won't be able to use it to login.",
      async () => {
        try {
          await api.delete(`/passkeys/${id}`);
          setPasskeys((prev) => prev.filter((pk) => pk.id !== id));
          showNotification('Passkey removed.', 'success');
        } catch {
          showNotification('Failed to remove passkey.', 'danger');
        }
      }
    );
  };

  return (
    <Sheet variant="outlined" sx={{ p: 3, borderRadius: 'md', bgcolor: 'background.level1' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
        <Box>
          <Typography level="title-md" startDecorator={<Fingerprint color="primary" />}>
            Passkeys
          </Typography>
          <Typography level="body-xs" color="neutral" sx={{ mt: 0.5 }}>
            Sign in securely with FaceID, TouchID, or a hardware key.
          </Typography>
        </Box>
        <Button
          variant="solid"
          color="primary"
          startDecorator={<Add />}
          onClick={() => {
            setNewName('');
            setAddOpen(true);
          }}
          loading={loading}
        >
          Add Passkey
        </Button>
      </Stack>

      <List sx={{ '--ListItem-paddingY': '12px' }}>
        {passkeys.map((pk, idx) => (
          <ListItem
            key={pk.id}
            sx={{
              borderBottom: idx < passkeys.length - 1 ? '1px solid' : 'none',
              borderColor: 'divider',
            }}
          >
            <ListItemDecorator>
              <Fingerprint sx={{ opacity: 0.5 }} />
            </ListItemDecorator>
            <ListItemContent>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography level="title-sm">
                  {pk.name || `Passkey (${pk.deviceType || 'Unknown'})`}
                </Typography>
                <Chip size="sm" variant="soft" color="neutral">
                  {new Date(pk.createdAt).toLocaleDateString()}
                </Chip>
              </Box>
              <Typography level="body-xs" color="neutral">
                {pk.name ? `${pk.deviceType || 'Unknown device'} · ` : ''}
                Last used: {pk.lastUsedAt ? new Date(pk.lastUsedAt).toLocaleString() : 'Never'}
              </Typography>
            </ListItemContent>
            <IconButton
              size="sm"
              color="neutral"
              variant="plain"
              aria-label="Rename passkey"
              onClick={() => {
                setRenameTarget(pk);
                setRenameName(pk.name || '');
              }}
            >
              <Edit />
            </IconButton>
            <IconButton
              size="sm"
              color="danger"
              variant="plain"
              aria-label="Delete passkey"
              onClick={() => handleDelete(pk.id)}
            >
              <Delete />
            </IconButton>
          </ListItem>
        ))}
        {passkeys.length === 0 && (
          <Typography level="body-sm" sx={{ p: 2, textAlign: 'center', opacity: 0.5 }}>
            No passkeys registered.
          </Typography>
        )}
      </List>

      {/* Add Passkey dialog — optional name so multiple keys can be told apart */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)}>
        <ModalDialog sx={{ maxWidth: 420 }}>
          <DialogTitle>Add a Passkey</DialogTitle>
          <DialogContent>
            <Typography level="body-sm" sx={{ mb: 2 }}>
              Name this passkey so you can tell it apart from your others. This is optional — you
              can rename it later.
            </Typography>
            <FormControl>
              <FormLabel>Name</FormLabel>
              <Input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Work Laptop, iPhone"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleRegister();
                }}
              />
            </FormControl>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleRegister} loading={loading}>
              Continue
            </Button>
            <Button variant="plain" color="neutral" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
          </DialogActions>
        </ModalDialog>
      </Modal>

      {/* Rename dialog */}
      <Modal open={!!renameTarget} onClose={() => setRenameTarget(null)}>
        <ModalDialog sx={{ maxWidth: 420 }}>
          <DialogTitle>Rename Passkey</DialogTitle>
          <DialogContent>
            <FormControl>
              <FormLabel>Name</FormLabel>
              <Input
                autoFocus
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleRename();
                }}
              />
            </FormControl>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleRename}>Save</Button>
            <Button variant="plain" color="neutral" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
          </DialogActions>
        </ModalDialog>
      </Modal>
    </Sheet>
  );
}
