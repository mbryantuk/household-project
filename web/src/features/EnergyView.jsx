import { useState, useEffect, useCallback } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Box,
  Typography,
  Grid,
  Card,
  Avatar,
  IconButton,
  Button,
  Modal,
  ModalDialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Input,
  FormControl,
  FormLabel,
  Select,
  Option,
  Stack,
  Chip,
  CircularProgress,
  Divider,
  Textarea,
  Checkbox,
} from '@mui/joy';
import { Edit, Delete, ElectricBolt, Add, ReceiptLong, ShowChart } from '@mui/icons-material';
import { getEmojiColor } from '../utils/colors';
import UtilityUsageChart from '../components/ui/UtilityUsageChart';

export default function EnergyView() {
  const {
    api,
    household,
    isDark,
    showNotification,
    confirmAction,
    user: currentUser,
  } = useOutletContext();
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [editAccount, setEditAccount] = useState(null);
  const [isNew, setIsNew] = useState(false);

  const isAdmin = currentUser?.role === 'admin';
  const householdId = household?.id;

  const [selectedAnalyticsId, setSelectedAnalyticsId] = useState(null);

  const fetchAccounts = useCallback(async () => {
    if (!householdId) {
      // No household in context yet — clear the loading gate so the page
      // renders (empty) instead of hanging on the spinner forever.
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api.get(`/households/${householdId}/utilities/energy`);
      setAccounts(res.data || []);
    } catch (err) {
      console.error('Failed to fetch energy accounts', err);
    } finally {
      setLoading(false);
    }
  }, [api, householdId]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data = Object.fromEntries(formData.entries());

    try {
      if (isNew) {
        await api.post(`/households/${householdId}/utilities/energy`, data);
        showNotification('Energy account added.', 'success');
      } else {
        await api.put(`/households/${householdId}/utilities/energy/${editAccount.id}`, data);
        showNotification('Energy account updated.', 'success');
      }
      fetchAccounts();
      setEditAccount(null);
      setIsNew(false);
    } catch {
      showNotification('Failed to save account.', 'danger');
    }
  };

  const handleDelete = async (id) => {
    confirmAction(
      'Delete Energy Account',
      'Are you sure you want to delete this energy account? This cannot be undone.',
      async () => {
        try {
          await api.delete(`/households/${householdId}/utilities/energy/${id}`);
          showNotification('Energy account deleted', 'success');
          fetchAccounts();
        } catch {
          showNotification('Failed to delete', 'danger');
        }
      }
    );
  };

  if (loading)
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
        <CircularProgress />
      </Box>
    );

  return (
    <Box>
      <Box
        sx={{
          mb: 4,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 2,
        }}
      >
        <Box>
          <Typography level="h2" sx={{ fontWeight: 'lg', mb: 0.5, fontSize: '1.5rem' }}>
            Energy Accounts
          </Typography>
          <Typography level="body-md" color="neutral">
            Monitor electricity and gas usage and tariffs.
          </Typography>
        </Box>
        <Box>
          {isAdmin && (
            <Button
              variant="solid"
              startDecorator={<Add />}
              onClick={() => {
                setEditAccount({});
                setIsNew(true);
              }}
            >
              Add Account
            </Button>
          )}
        </Box>
      </Box>

      <Grid container spacing={3}>
        {accounts.length === 0 && (
          <Grid xs={12}>
            <Stack spacing={2} sx={{ alignItems: 'center', py: 8, textAlign: 'center' }}>
              <Box
                sx={{
                  width: 80,
                  height: 80,
                  borderRadius: '50%',
                  bgcolor: 'background.level1',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ElectricBolt sx={{ fontSize: 40, color: 'neutral.400' }} />
              </Box>
              <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                No Energy Accounts
              </Typography>
              <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                Track your energy providers, tariffs, and contract end dates to manage your usage
                and costs.
              </Typography>
              {isAdmin && (
                <Button
                  variant="soft"
                  color="primary"
                  startDecorator={<Add />}
                  onClick={() => {
                    setEditAccount({});
                    setIsNew(true);
                  }}
                  sx={{ mt: 1 }}
                >
                  Add Your First Account
                </Button>
              )}
              <Typography level="body-xs" color="neutral" sx={{ mt: 2 }}>
                💡 Tip: Add your contract end date to receive reminders when it's time to renew.
              </Typography>
            </Stack>
          </Grid>
        )}
        {accounts.map((a) => (
          <Grid xs={12} sm={6} md={4} key={a.id}>
            <Card
              variant="outlined"
              sx={{ borderRadius: 'md', height: '100%', flexDirection: 'row', p: 2 }}
            >
              <Box sx={{ display: 'flex', gap: 2, width: '100%' }}>
                <Avatar
                  size="lg"
                  sx={{
                    bgcolor: getEmojiColor(a.provider, isDark),
                  }}
                >
                  <ElectricBolt />
                </Avatar>
                <Box sx={{ flexGrow: 1 }}>
                  <Typography level="title-md" sx={{ fontWeight: 'lg' }}>
                    {a.provider}
                  </Typography>
                  <Typography level="body-sm" color="neutral">
                    {a.type}
                  </Typography>

                  <Stack spacing={1} mt={1}>
                    {a.account_number && (
                      <Typography level="body-xs">Acc: {a.account_number}</Typography>
                    )}
                    {a.tariff_name && (
                      <Typography
                        level="body-xs"
                        startDecorator={<ReceiptLong sx={{ fontSize: '1rem' }} />}
                      >
                        {a.tariff_name}
                      </Typography>
                    )}
                    {a.contractend && (
                      <Chip
                        size="sm"
                        color={new Date(a.contractend) < new Date() ? 'warning' : 'neutral'}
                        variant="outlined"
                      >
                        Ends: {a.contractend}
                      </Chip>
                    )}
                  </Stack>
                </Box>
                {isAdmin && (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                    <IconButton
                      size="sm"
                      variant="plain"
                      color="primary"
                      aria-label="Show analytics"
                      onClick={() =>
                        setSelectedAnalyticsId(selectedAnalyticsId === a.id ? null : a.id)
                      }
                    >
                      <ShowChart />
                    </IconButton>
                    <IconButton
                      size="sm"
                      variant="plain"
                      aria-label={`Edit ${a.provider}`}
                      onClick={() => {
                        setEditAccount(a);
                        setIsNew(false);
                      }}
                    >
                      <Edit />
                    </IconButton>
                    <IconButton
                      size="sm"
                      variant="plain"
                      color="danger"
                      aria-label={`Delete ${a.provider}`}
                      onClick={() => handleDelete(a.id)}
                    >
                      <Delete />
                    </IconButton>
                  </Box>
                )}
              </Box>
              {selectedAnalyticsId === a.id && (
                <Box sx={{ width: '100%', mt: 2 }}>
                  <Divider />
                  <UtilityUsageChart
                    api={api}
                    householdId={householdId}
                    type="energy"
                    accountId={a.id}
                    unit={a.type.includes('Gas') ? 'm³' : 'kWh'}
                  />
                </Box>
              )}
            </Card>
          </Grid>
        ))}
      </Grid>

      <Modal open={Boolean(editAccount)} onClose={() => setEditAccount(null)}>
        <ModalDialog sx={{ maxWidth: 800, width: '100%' }}>
          <DialogTitle>
            {isNew ? 'Add Energy Account' : `Edit ${editAccount?.provider}`}
          </DialogTitle>
          <DialogContent>
            <form onSubmit={handleSubmit}>
              <Grid container spacing={2} sx={{ mt: 1 }}>
                <Grid xs={12} md={6}>
                  <FormControl required>
                    <FormLabel>Energy Provider</FormLabel>
                    <Input name="provider" defaultValue={editAccount?.provider} />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Account Type</FormLabel>
                    <Select name="type" defaultValue={editAccount?.type || 'Dual Fuel'}>
                      <Option value="Dual Fuel">Dual Fuel</Option>
                      <Option value="Electric Only">Electric Only</Option>
                      <Option value="Gas Only">Gas Only</Option>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Account Number</FormLabel>
                    <Input name="account_number" defaultValue={editAccount?.account_number} />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Tariff Name</FormLabel>
                    <Input name="tariff_name" defaultValue={editAccount?.tariff_name} />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Contract End Date</FormLabel>
                    <Input name="contractend" type="date" defaultValue={editAccount?.contractend} />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Payment Method</FormLabel>
                    <Input name="payment_method" defaultValue={editAccount?.payment_method} />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={3}>
                  <FormControl>
                    <FormLabel>Monthly Amount (£)</FormLabel>
                    <Input
                      name="monthly_amount"
                      type="number"
                      step="0.01"
                      defaultValue={editAccount?.monthly_amount}
                    />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={3}>
                  <FormControl>
                    <FormLabel>Payment Day</FormLabel>
                    <Input
                      name="payment_day"
                      type="number"
                      min="1"
                      max="31"
                      defaultValue={editAccount?.payment_day}
                    />
                  </FormControl>
                </Grid>
                <Grid xs={12}>
                  <Checkbox
                    label="Nearest Working Day (Next)"
                    name="nearest_working_day"
                    defaultChecked={editAccount?.nearest_working_day !== 0}
                    value="1"
                  />
                </Grid>

                <Grid xs={12}>
                  <Divider>Electric Meter Info</Divider>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Meter Serial</FormLabel>
                    <Input
                      name="electric_meter_serial"
                      defaultValue={editAccount?.electric_meter_serial}
                    />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>MPAN</FormLabel>
                    <Input name="electric_mpan" defaultValue={editAccount?.electric_mpan} />
                  </FormControl>
                </Grid>

                <Grid xs={12}>
                  <Divider>Gas Meter Info</Divider>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>Meter Serial</FormLabel>
                    <Input name="gas_meter_serial" defaultValue={editAccount?.gas_meter_serial} />
                  </FormControl>
                </Grid>
                <Grid xs={12} md={6}>
                  <FormControl>
                    <FormLabel>MPRN</FormLabel>
                    <Input name="gas_mprn" defaultValue={editAccount?.gas_mprn} />
                  </FormControl>
                </Grid>

                <Grid xs={12}>
                  <FormControl>
                    <FormLabel>Notes</FormLabel>
                    <Textarea name="notes" defaultValue={editAccount?.notes} minRows={2} />
                  </FormControl>
                </Grid>
              </Grid>
              <DialogActions>
                <Button variant="plain" color="neutral" onClick={() => setEditAccount(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="solid">
                  Save Account
                </Button>
              </DialogActions>
            </form>
          </DialogContent>
        </ModalDialog>
      </Modal>
    </Box>
  );
}
