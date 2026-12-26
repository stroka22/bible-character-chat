import React from 'react';
import { SafeAreaView, Text, TouchableOpacity, View, Alert, ActivityIndicator, Linking, ScrollView } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import { theme } from '../theme';
import { IAP_DISABLED, purchaseMonthly, purchaseYearly, restorePurchases } from '../lib/iap';
import { isPremiumUser } from '../lib/tier';

const PRIVACY_URL = 'https://faithtalkai.com/privacy';
const TERMS_URL = 'https://faithtalkai.com/terms';

const PREMIUM_FEATURES = [
  'Access saved conversations in My Walk',
  'All Bible Study lessons',
  'Roundtable discussions',
  'Invite friends to conversations',
  'Share and copy conversations',
];

type PurchaseResult = { ok: boolean; error?: { message?: string } | string };

export default function Paywall() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const [busy, setBusy] = React.useState(false);
  const [premium, setPremium] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);

  const refreshStatus = React.useCallback(async () => {
    if (!user?.id) {
      setPremium(false);
      return false;
    }
    const active = await isPremiumUser(user.id);
    setPremium(active);
    return active;
  }, [user?.id]);

  React.useEffect(() => {
    if (!IAP_DISABLED) return;
    refreshStatus().catch(() => setPremium(false));
  }, [refreshStatus]);

  const onMonthly = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await purchaseMonthly(user?.id) as PurchaseResult;
      if (!res.ok) {
        const errMsg = (typeof res.error === 'string' ? res.error : res.error?.message) || 'Purchase could not be completed. Please ensure IAP products are configured in App Store Connect.';
        throw new Error(errMsg);
      }
      Alert.alert('Success', 'You are now Premium. Enjoy!');
    } catch (e: any) {
      Alert.alert('Purchase Issue', e?.message || 'Unable to complete purchase. Please try again later.');
    } finally { setBusy(false); }
  };

  const onYearly = async () => {
    if (busy) return; setBusy(true);
    try {
      const res = await purchaseYearly(user?.id) as PurchaseResult;
      if (!res.ok) {
        const errMsg = (typeof res.error === 'string' ? res.error : res.error?.message) || 'Purchase could not be completed. Please ensure IAP products are configured in App Store Connect.';
        throw new Error(errMsg);
      }
      Alert.alert('Success', 'You are now Premium. Enjoy!');
    } catch (e: any) {
      Alert.alert('Purchase Issue', e?.message || 'Unable to complete purchase. Please try again later.');
    } finally { setBusy(false); }
  };

  const onRestore = async () => {
    if (busy) return; setBusy(true);
    try {
      const { restored } = await restorePurchases(user?.id);
      Alert.alert('Restore', restored ? 'Purchases restored.' : 'No active purchases found.');
    } catch {
      Alert.alert('Restore', 'Unable to restore purchases.');
    } finally { setBusy(false); }
  };

  const onRefreshStatus = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const active = await refreshStatus();
      Alert.alert(
        'Account status',
        active
          ? 'Premium features are unlocked for this account.'
          : 'This account does not currently have Premium access.'
      );
    } catch {
      Alert.alert('Account status', 'Unable to refresh account status. Please try again.');
    } finally {
      setRefreshing(false);
    }
  };

  const goBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainTabs');
    }
  };

  if (IAP_DISABLED) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}>
          <TouchableOpacity onPress={goBack} style={{ alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 16 }}>
            <Text style={{ color: theme.colors.muted, fontSize: 16 }}>← Back</Text>
          </TouchableOpacity>
          <Text style={{ color: theme.colors.accent, fontSize: 22, fontWeight: '800' }}>Premium</Text>
          <Text style={{ color: theme.colors.text, lineHeight: 20 }}>
            Premium includes these features:
          </Text>
          <View style={{ backgroundColor: theme.colors.card, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: theme.colors.border, gap: 8 }}>
            {PREMIUM_FEATURES.map((feature) => (
              <Text key={feature} style={{ color: theme.colors.text, fontSize: 14 }}>✓ {feature}</Text>
            ))}
          </View>

          {!user ? (
            <View style={{ gap: 10, marginTop: 4 }}>
              <Text style={{ color: theme.colors.text, lineHeight: 20 }}>
                Sign in to an existing Premium account to use these features in the app.
              </Text>
              <TouchableOpacity
                onPress={() => navigation.navigate('Login')}
                style={{ backgroundColor: theme.colors.primary, paddingVertical: 14, borderRadius: 12, alignItems: 'center' }}
              >
                <Text style={{ color: theme.colors.primaryText, fontWeight: '800', fontSize: 16 }}>Sign In</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ gap: 10, marginTop: 4 }}>
              <Text style={{ color: theme.colors.text, lineHeight: 20 }}>
                {premium
                  ? 'Premium features are unlocked for this account.'
                  : 'Premium features are automatically unlocked for accounts with an active Premium membership.'}
              </Text>
              <TouchableOpacity
                onPress={onRefreshStatus}
                disabled={refreshing}
                style={{ backgroundColor: theme.colors.primary, paddingVertical: 14, borderRadius: 12, alignItems: 'center', opacity: refreshing ? 0.6 : 1 }}
              >
                <Text style={{ color: theme.colors.primaryText, fontWeight: '800', fontSize: 16 }}>
                  {refreshing ? 'Refreshing…' : 'Refresh account status'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <TouchableOpacity
            onPress={goBack}
            style={{ backgroundColor: theme.colors.card, paddingVertical: 12, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border }}
          >
            <Text style={{ color: theme.colors.text, fontWeight: '700' }}>Close</Text>
          </TouchableOpacity>

          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 8 }}>
            <TouchableOpacity onPress={() => Linking.openURL(PRIVACY_URL)}>
              <Text style={{ color: theme.colors.accent, fontSize: 13, textDecorationLine: 'underline' }}>Privacy Policy</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => Linking.openURL(TERMS_URL)}>
              <Text style={{ color: theme.colors.accent, fontSize: 13, textDecorationLine: 'underline' }}>Terms of Use</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <View style={{ padding: 16, gap: 12 }}>
        <TouchableOpacity onPress={goBack} style={{ alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 16 }}>
          <Text style={{ color: theme.colors.muted, fontSize: 16 }}>← Back</Text>
        </TouchableOpacity>
        <Text style={{ color: theme.colors.accent, fontSize: 22, fontWeight: '800' }}>Go Premium</Text>
        <Text style={{ color: theme.colors.text }}>
          Unlock roundtables, saving, and premium studies.
        </Text>
        <View style={{ marginTop: 12, gap: 10 }}>
          <TouchableOpacity onPress={onMonthly} disabled={busy} style={{ backgroundColor: theme.colors.primary, paddingVertical: 14, borderRadius: 12, alignItems: 'center' }}>
            <Text style={{ color: theme.colors.primaryText, fontWeight: '900', fontSize: 16 }}>Monthly — $5.99/month</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onYearly} disabled={busy} style={{ backgroundColor: theme.colors.card, paddingVertical: 14, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900', fontSize: 16 }}>Yearly — $59.99/year</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onRestore} disabled={busy} style={{ backgroundColor: theme.colors.surface, paddingVertical: 12, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border }}>
            <Text style={{ color: theme.colors.text, fontWeight: '700' }}>Restore Purchases</Text>
          </TouchableOpacity>
          {busy && <ActivityIndicator color={theme.colors.primary} style={{ marginTop: 6 }} />}
        </View>

        <Text style={{ color: theme.colors.muted, fontSize: 12, textAlign: 'center', marginTop: 16, lineHeight: 18 }}>
          Subscriptions automatically renew unless canceled at least 24 hours before the end of the current period.
          Manage subscriptions in your Apple ID settings.
        </Text>

        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 12 }}>
          <TouchableOpacity onPress={() => Linking.openURL(PRIVACY_URL)}>
            <Text style={{ color: theme.colors.accent, fontSize: 13, textDecorationLine: 'underline' }}>Privacy Policy</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => Linking.openURL(TERMS_URL)}>
            <Text style={{ color: theme.colors.accent, fontSize: 13, textDecorationLine: 'underline' }}>Terms of Use</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}
