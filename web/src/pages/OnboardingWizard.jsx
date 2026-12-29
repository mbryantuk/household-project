import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Typography,
  Stepper,
  Step,
  StepIndicator,
  Sheet,
  Button,
  Stack,
  FormControl,
  FormLabel,
  Input,
  Avatar,
  IconButton,
  Grid,
  CircularProgress,
  Select,
  Option,
  Modal,
  ModalDialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Card,
} from '@mui/joy';
import {
  Home,
  People,
  DirectionsCar,
  Inventory2,
  CheckCircle,
  ArrowForward,
  ArrowBack,
  Add,
  Edit,
  DoneAll,
} from '@mui/icons-material';
import { useNavigate, useParams, useOutletContext } from 'react-router-dom';
import { useMachine } from '@xstate/react';
import { onboardingMachine } from './onboarding/onboardingMachine';
import { useAuth } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import EmojiPicker from '../components/EmojiPicker';

const stepConfig = [
  { label: 'Household', icon: <Home />, state: 'welcome' },
  { label: 'Residents', icon: <People />, state: 'householdSetup' },
  { label: 'Vehicles', icon: <DirectionsCar />, state: 'memberSync' },
  { label: 'Assets', icon: <Inventory2 />, state: 'financeImport' },
  { label: 'Finish', icon: <DoneAll />, state: 'complete' },
];

// Linear step order, derived from stepConfig — used to resume a partially
// completed onboarding (Item 47) by replaying NEXT transitions to the saved step.
const STEP_ORDER = stepConfig.map((s) => s.state);

export default function OnboardingWizard() {
  const { id: householdId } = useParams();
  const navigate = useNavigate();
  const { api } = useAuth();
  // onSelectHousehold lives in the HouseholdLayout outlet context, not in
  // HouseholdContext — destructuring it from useHousehold() yielded undefined and
  // "Go to Dashboard" threw TypeError on the finish screen.
  const { onSelectHousehold } = useOutletContext() || {};
  const { showNotification } = useUI();

  const [state, send] = useMachine(onboardingMachine);
  const [data, setData] = useState({
    loading: true,
    household: null,
    members: [],
    vehicles: [],
    assets: [],
    editItem: null,
  });
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  // Item 47: persist the current step so a refresh mid-onboarding resumes where
  // the user left off instead of restarting at the welcome screen. The machine's
  // NEXT transitions are pure (no side effects), so replaying them to the saved
  // step is a safe way to restore position; the entered data itself is already
  // persisted server-side as it is added.
  const restoredRef = useRef(false);
  const stepStorageKey = `onboarding-step-${householdId}`;

  useEffect(() => {
    if (restoredRef.current || !householdId) return;
    restoredRef.current = true;
    const saved = localStorage.getItem(stepStorageKey);
    if (saved && STEP_ORDER.includes(saved) && saved !== 'welcome') {
      const targetIdx = STEP_ORDER.indexOf(saved);
      for (let i = 0; i < targetIdx; i++) send({ type: 'NEXT' });
    }
  }, [householdId, stepStorageKey, send]);

  useEffect(() => {
    if (!restoredRef.current || !householdId) return;
    localStorage.setItem(stepStorageKey, state.value);
  }, [state.value, stepStorageKey, householdId]);

  useEffect(() => {
    if (!householdId || !api) return;

    const loadData = async () => {
      try {
        const [hRes, mRes, vRes, aRes] = await Promise.all([
          api.get(`/households/${householdId}`),
          api.get(`/households/${householdId}/members`),
          api.get(`/households/${householdId}/vehicles`),
          api.get(`/households/${householdId}/assets`),
        ]);
        setData((prev) => ({
          ...prev,
          household: hRes.data,
          members: mRes.data || [],
          vehicles: vRes.data || [],
          assets: aRes.data || [],
          loading: false,
        }));
      } catch {
        showNotification('Failed to load household data.', 'danger');
      }
    };
    loadData();
  }, [householdId, api, showNotification]);

  const activeStep = stepConfig.findIndex((s) => state.matches(s.state));

  const handleComplete = async () => {
    if (data.household) await onSelectHousehold?.(data.household);
    navigate(`/household/${householdId}/dashboard`);
  };

  const refreshData = async (key, endpoint) => {
    const res = await api.get(endpoint);
    setData((prev) => ({ ...prev, [key]: res.data || [] }));
  };

  const saveItem = async (e) => {
    e.preventDefault();
    const formData = Object.fromEntries(new FormData(e.currentTarget));
    const domain = activeStep === 1 ? 'members' : activeStep === 2 ? 'vehicles' : 'assets';

    try {
      if (data.editItem?.id) {
        await api.put(`/households/${householdId}/${domain}/${data.editItem.id}`, formData);
      } else {
        await api.post(`/households/${householdId}/${domain}`, formData);
      }
      await refreshData(domain, `/households/${householdId}/${domain}`);
      setData((prev) => ({ ...prev, editItem: null }));
    } catch {
      showNotification(`Failed to save ${domain}`, 'danger');
    }
  };

  if (data.loading)
    return (
      <Box sx={{ display: 'flex', height: '60vh', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress size="lg" />
      </Box>
    );

  return (
    <Box data-testid="onboarding-view" sx={{ maxWidth: 800, mx: 'auto', py: 4, px: 2 }}>
      <Typography level="h1" textAlign="center" mb={1}>
        Welcome to {data.household?.name}
      </Typography>
      <Typography level="body-md" textAlign="center" color="neutral" mb={4}>
        Let's get your household set up in a few simple steps.
      </Typography>

      <Stepper sx={{ mb: 6 }}>
        {stepConfig.map((step, index) => (
          <Step
            key={step.label}
            indicator={
              <StepIndicator
                variant={activeStep >= index ? 'solid' : 'outlined'}
                color={activeStep >= index ? 'primary' : 'neutral'}
              >
                {activeStep > index ? <CheckCircle /> : step.icon}
              </StepIndicator>
            }
            active={activeStep === index}
            completed={activeStep > index}
          >
            <Typography level="title-sm" sx={{ display: { xs: 'none', md: 'block' } }}>
              {step.label}
            </Typography>
          </Step>
        ))}
      </Stepper>

      <Sheet variant="outlined" sx={{ p: { xs: 2, md: 4 }, borderRadius: 'xl', boxShadow: 'sm' }}>
        {state.matches('welcome') && (
          <Box>
            <Typography level="h3" mb={1}>
              Household Overview
            </Typography>
            <Typography level="body-sm" color="neutral" mb={3}>
              Confirm your primary household details.
            </Typography>
            <Grid container spacing={2}>
              <Grid xs={12} sm={6}>
                <FormControl>
                  <FormLabel>Name</FormLabel>
                  <Input value={data.household?.name} readOnly variant="soft" />
                </FormControl>
              </Grid>
              <Grid xs={12} sm={6}>
                <FormControl>
                  <FormLabel>Currency</FormLabel>
                  <Input value={data.household?.currency} readOnly variant="soft" />
                </FormControl>
              </Grid>
            </Grid>
          </Box>
        )}

        {state.matches('householdSetup') && (
          <Box>
            <Stack direction="row" justifyContent="space-between" mb={3}>
              <Typography level="h3">Residents & Family</Typography>
              <Button
                startDecorator={<Add />}
                onClick={() => setData((prev) => ({ ...prev, editItem: { emoji: '👤' } }))}
              >
                Add Person
              </Button>
            </Stack>
            <Grid container spacing={2}>
              {data.members.map((m) => (
                <Grid key={m.id} xs={12} sm={6}>
                  <Card
                    variant="soft"
                    sx={{ flexDirection: 'row', alignItems: 'center', gap: 2, p: 1.5 }}
                  >
                    <Avatar size="lg">{m.emoji}</Avatar>
                    <Box sx={{ flexGrow: 1 }}>
                      <Typography level="title-md">{m.name}</Typography>
                      <Typography level="body-xs">{m.type}</Typography>
                    </Box>
                    <IconButton
                      size="sm"
                      aria-label="Edit member"
                      onClick={() => setData((prev) => ({ ...prev, editItem: m }))}
                    >
                      <Edit />
                    </IconButton>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Box>
        )}

        {state.matches('memberSync') && (
          <Box>
            <Stack direction="row" justifyContent="space-between" mb={3}>
              <Typography level="h3">Garage & Fleet</Typography>
              <Button
                startDecorator={<Add />}
                onClick={() => setData((prev) => ({ ...prev, editItem: { emoji: '🚗' } }))}
              >
                Add Vehicle
              </Button>
            </Stack>
            <Grid container spacing={2}>
              {data.vehicles.map((v) => (
                <Grid key={v.id} xs={12} sm={6}>
                  <Card
                    variant="soft"
                    sx={{ flexDirection: 'row', alignItems: 'center', gap: 2, p: 1.5 }}
                  >
                    <Avatar size="lg">{v.emoji}</Avatar>
                    <Box sx={{ flexGrow: 1 }}>
                      <Typography level="title-md">
                        {v.make} {v.model}
                      </Typography>
                    </Box>
                    <IconButton
                      size="sm"
                      aria-label="Edit vehicle"
                      onClick={() => setData((prev) => ({ ...prev, editItem: v }))}
                    >
                      <Edit />
                    </IconButton>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Box>
        )}

        {state.matches('financeImport') && (
          <Box>
            <Stack direction="row" justifyContent="space-between" mb={3}>
              <Typography level="h3">Assets & Inventory</Typography>
              <Button
                startDecorator={<Add />}
                onClick={() => setData((prev) => ({ ...prev, editItem: { emoji: '📦' } }))}
              >
                Add Asset
              </Button>
            </Stack>
            <Grid container spacing={2}>
              {data.assets.map((a) => (
                <Grid key={a.id} xs={12} sm={6}>
                  <Card
                    variant="soft"
                    sx={{ flexDirection: 'row', alignItems: 'center', gap: 2, p: 1.5 }}
                  >
                    <Avatar size="lg">{a.emoji}</Avatar>
                    <Box sx={{ flexGrow: 1 }}>
                      <Typography level="title-md">{a.name}</Typography>
                    </Box>
                    <IconButton
                      size="sm"
                      aria-label="Edit asset"
                      onClick={() => setData((prev) => ({ ...prev, editItem: a }))}
                    >
                      <Edit />
                    </IconButton>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Box>
        )}

        {state.matches('complete') && (
          <Box sx={{ textAlign: 'center', py: 4 }}>
            <Avatar
              color="success"
              variant="soft"
              sx={{ width: 100, height: 100, mx: 'auto', mb: 3, fontSize: '4rem' }}
            >
              ✨
            </Avatar>
            <Typography level="h2" mb={1}>
              You're all set!
            </Typography>
            <Button size="lg" onClick={handleComplete} endDecorator={<ArrowForward />}>
              Go to Dashboard
            </Button>
          </Box>
        )}

        {!state.matches('complete') && (
          <Box
            sx={{
              mt: 6,
              pt: 3,
              borderTop: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <Button
              variant="plain"
              color="neutral"
              startDecorator={<ArrowBack />}
              onClick={() => send({ type: 'BACK' })}
              disabled={state.matches('welcome')}
            >
              Back
            </Button>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button variant="plain" color="neutral" onClick={() => send({ type: 'SKIP' })}>
                Skip for now
              </Button>
              <Button
                variant="solid"
                onClick={() => send({ type: 'NEXT' })}
                endDecorator={<ArrowForward />}
              >
                Next
              </Button>
            </Stack>
          </Box>
        )}
      </Sheet>

      <Modal
        open={Boolean(data.editItem)}
        onClose={() => setData((prev) => ({ ...prev, editItem: null }))}
      >
        <ModalDialog>
          <DialogTitle>{data.editItem?.id ? 'Edit' : 'Add New'}</DialogTitle>
          <DialogContent>
            <form onSubmit={saveItem}>
              <Stack spacing={2} mt={1}>
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <IconButton
                    variant="outlined"
                    aria-label="Choose emoji"
                    onClick={() => setEmojiPickerOpen(true)}
                    sx={{ width: 48, height: 48, fontSize: '1.5rem' }}
                  >
                    {data.editItem?.emoji || '🏠'}
                  </IconButton>
                  <Input name="emoji" type="hidden" value={data.editItem?.emoji || ''} />
                  <FormControl required sx={{ flexGrow: 1 }}>
                    <FormLabel>Name / Make</FormLabel>
                    <Input
                      name={activeStep === 2 ? 'make' : 'name'}
                      defaultValue={activeStep === 2 ? data.editItem?.make : data.editItem?.name}
                      autoFocus
                    />
                  </FormControl>
                </Box>
                {activeStep === 1 && (
                  <FormControl required>
                    <FormLabel>Type</FormLabel>
                    <Select name="type" defaultValue={data.editItem?.type || 'adult'}>
                      <Option value="adult">Adult</Option>
                      <Option value="child">Child</Option>
                      <Option value="pet">Pet</Option>
                    </Select>
                  </FormControl>
                )}
                {activeStep === 2 && (
                  <FormControl required>
                    <FormLabel>Model</FormLabel>
                    <Input name="model" defaultValue={data.editItem?.model} />
                  </FormControl>
                )}
                <DialogActions>
                  <Button
                    variant="plain"
                    color="neutral"
                    onClick={() => setData((prev) => ({ ...prev, editItem: null }))}
                  >
                    Cancel
                  </Button>
                  <Button type="submit">Save</Button>
                </DialogActions>
              </Stack>
            </form>
          </DialogContent>
        </ModalDialog>
      </Modal>

      <EmojiPicker
        open={emojiPickerOpen}
        onClose={() => setEmojiPickerOpen(false)}
        onEmojiSelect={(e) => {
          setData((prev) => ({ ...prev, editItem: { ...data.editItem, emoji: e } }));
          setEmojiPickerOpen(false);
        }}
      />
    </Box>
  );
}
