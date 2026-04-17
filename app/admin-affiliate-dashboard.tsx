/**
 * Admin Affiliate Dashboard
 * Shows affiliates and their referred owners with earnings.
 * Accessed via Admin → Affiliates (after code verify).
 */
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  TouchableOpacity,
  Pressable,
} from 'react-native';
import { alert } from '../utils/alert';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { AffiliateAddBottomSheet } from '../components/AffiliateAddBottomSheet';
import { getAffiliateOwnerEarnings } from '../services/referralService';
import { copyToClipboard } from '../utils/clipboard';

const API_URL = process.env.EXPO_PUBLIC_API_URL || '';

function adminFetch(path: string, token: string, options: RequestInit = {}): Promise<Response> {
  const headers = { 'Content-Type': 'application/json', 'x-admin-key': token, ...(options.headers as object) };
  const url = `${API_URL}${path}`;
  return fetch(url, { ...options, headers }).then(res => {
    if (res.status === 404 && path.startsWith('/api/admin')) return fetch(url.replace('/api/admin', '/admin'), { ...options, headers });
    return res;
  });
}

type Affiliate = { id: string; full_name: string; email: string | null };
type AffiliateRow = {
  affiliate_id?: string;
  owner_id?: string;
  affiliate_name: string;
  affiliate_email: string | null;
  affiliate_code?: string | null;
  owner_name: string | null;
  owner_email: string;
  lifetime_owner_earnings: number;
  lifetime_platform_fee: number;
  lifetime_booking_total?: number;
};

function formatMoney(n: number) {
  return '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export default function AdminAffiliateDashboardScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string }>();
  const adminToken = params.token || '';
  const [affiliateRows, setAffiliateRows] = useState<AffiliateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [affiliateName, setAffiliateName] = useState('');
  const [affiliateEmail, setAffiliateEmail] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignSuccess, setAssignSuccess] = useState<string | null>(null);
  const [assignLoading, setAssignLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [generatingCodeFor, setGeneratingCodeFor] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      if (adminToken && API_URL && API_URL !== 'https://your-api.com') {
        const headers = { 'Content-Type': 'application/json', 'x-admin-key': adminToken };
        let affiliateRes = await fetch(`${API_URL}/api/admin/affiliate-owner-earnings`, { headers });
        if (affiliateRes.status === 404) {
          affiliateRes = await fetch(`${API_URL}/admin/affiliate-owner-earnings`, { headers });
        }
        if (affiliateRes.ok) {
          const data = await affiliateRes.json().catch(() => ({}));
          setAffiliateRows(data.rows || []);
          return;
        }
        if (affiliateRes.status === 404) {
          const a = await getAffiliateOwnerEarnings();
          setAffiliateRows(a as AffiliateRow[]);
          return;
        }
        const data = await affiliateRes.json().catch(() => ({}));
        setError(data.error || `Error ${affiliateRes.status}`);
        setAffiliateRows([]);
      } else {
        const a = await getAffiliateOwnerEarnings();
        setAffiliateRows(a as AffiliateRow[]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
      setAffiliateRows([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleAssign = async () => {
    if (!adminToken) return;
    const hasAffiliate = affiliateName.trim();
    const hasOwner = ownerEmail.trim();
    if (!hasAffiliate || !hasOwner) return;
    setAssignError(null);
    setAssignSuccess(null);
    setAssignLoading(true);
    try {
      if (!API_URL || API_URL === 'https://your-api.com') {
        setAssignError('Set EXPO_PUBLIC_API_URL in .env to add affiliates');
        setAssignLoading(false);
        return;
      }
      const createRes = await adminFetch('/api/admin/affiliates', adminToken, {
        method: 'POST',
        body: JSON.stringify({ full_name: affiliateName.trim(), email: affiliateEmail.trim() || null }),
      });
      let createData: { affiliate?: { id: string }; error?: string } = {};
      try {
        createData = await createRes.json();
      } catch {
        createData = { error: `Error ${createRes.status}` };
      }
      if (!createRes.ok) {
        const errMsg = createData.error || (createRes.status === 401 ? 'Invalid admin token' : createRes.status === 500 ? 'Backend error – check affiliates table exists (run migration 087)' : `Error ${createRes.status}`);
        setAssignError(errMsg);
        setAssignLoading(false);
        return;
      }
      const referrerId = createData.affiliate?.id;
      if (!referrerId) {
        setAssignError('Failed to create marketer');
        setAssignLoading(false);
        return;
      }
      const body = { owner_email: ownerEmail.trim(), referrer_id: referrerId };
      const res = await adminFetch('/api/admin/assign-owner', adminToken, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setAssignError(null);
        setAssignSuccess('Owner assigned successfully');
        setAffiliateName('');
        setAffiliateEmail('');
        load();
        alert('Affiliate assigned', '', [{ text: 'OK' }]);
      } else {
        let errMsg = data.error || 'Failed to assign';
        // Strip legacy "Unassign first (long-press...)" phrasing if backend returns it
        errMsg = errMsg.replace(/\s*Unassign first[^.]*\.?\s*/gi, '').replace(/\s*\(long-press[^)]*\)\s*/gi, '').trim() || 'Failed to assign';
        setAssignError(errMsg);
      }
    } catch (e) {
      setAssignError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setAssignLoading(false);
    }
  };

  useEffect(() => { load(); }, [adminToken]);
  const onRefresh = () => { setRefreshing(true); load(); };

  const handleGenerateCode = async (affiliateId: string) => {
    if (!adminToken || !API_URL || API_URL === 'https://your-api.com') return;
    setGeneratingCodeFor(affiliateId);
    try {
      const res = await adminFetch(`/api/admin/affiliates/${affiliateId}/generate-code`, adminToken, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        load();
      } else {
        alert('Failed', data.error || 'Could not generate code', [{ text: 'OK' }]);
      }
    } catch (e) {
      alert('Failed', e instanceof Error ? e.message : 'Could not generate code', [{ text: 'OK' }]);
    } finally {
      setGeneratingCodeFor(null);
    }
  };

  const handleCopyCode = async (code: string) => {
    const ok = await copyToClipboard(code);
    if (ok) alert('Copied', 'Code copied to clipboard', [{ text: 'OK' }]);
  };

  const handleUnassign = (row: AffiliateRow) => {
    if (!row.owner_id && !row.owner_email) return;
    alert(
      'Remove assignment',
      `Remove ${row.owner_name || row.owner_email} from ${row.affiliate_name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: async () => {
          if (!adminToken || !API_URL || API_URL === 'https://your-api.com') return;
          try {
            const body = row.owner_id ? { owner_id: row.owner_id } : { owner_email: row.owner_email };
            const res = await adminFetch('/api/admin/unassign-owner', adminToken, {
              method: 'POST',
              body: JSON.stringify(body),
            });
            if (res.ok) {
              load();
            } else {
              let data: { error?: string } = {};
              try { data = await res.json(); } catch { data = {}; }
              const errMsg = data.error || (res.status === 404 ? 'Redeploy backend for unassign' : res.status === 401 ? 'Invalid admin token' : `Error ${res.status}`);
              setError(errMsg);
              alert('Failed to remove', errMsg, [{ text: 'OK' }]);
            }
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed');
          }
        }},
      ]
    );
  };

  if (loading) {
    return (
      <LinearGradient colors={Theme.gradients.miamiOcean as [string, string, string]} style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          <WaveAnimation />
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={Theme.colors.neonBlue} />
          </View>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient colors={Theme.gradients.miamiOcean as [string, string, string]} style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton} activeOpacity={0.7}>
            <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.title}>Affiliates & Earnings</Text>
          {(adminToken && API_URL && API_URL !== 'https://your-api.com') ? (
            <TouchableOpacity onPress={() => setShowAddModal(true)} style={styles.plusButton} activeOpacity={0.7}>
              <Ionicons name="add-circle" size={32} color={Theme.colors.neonBlue} />
            </TouchableOpacity>
          ) : (
            <View style={styles.headerSpacer} />
          )}
        </View>
        {!API_URL || API_URL === 'https://your-api.com' ? (
          <View style={styles.hintBanner}>
            <Ionicons name="information-circle-outline" size={16} color={Theme.colors.lightGold} />
            <Text style={styles.hintText}>Set EXPO_PUBLIC_API_URL in .env to load affiliate data from the backend.</Text>
          </View>
        ) : null}
        {error && (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={16} color="#FF6B6B" />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Theme.colors.textPrimary} colors={[Theme.colors.primaryBlue]} />
          }
        >
          {/* Affiliates & Referred Owners */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Ionicons name="stats-chart-outline" size={22} color={Theme.colors.neonBlue} />
              <Text style={styles.sectionTitle}>Affiliates & Referred Owners</Text>
            </View>
            <View style={styles.card}>
              {affiliateRows.length === 0 ? (
                <View style={styles.emptyState}>
                  <Ionicons name="people-outline" size={40} color={Theme.colors.textTertiary} />
                  <Text style={styles.emptyTitle}>No affiliates yet</Text>
                  <Text style={styles.emptyText}>Add affiliates and assign owners to referrers in Supabase. See REFERRAL_AFFILIATE_SETUP.md.</Text>
                </View>
              ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={true}>
                <View style={styles.table}>
                  <View style={styles.tableHeader}>
                    <Text style={[styles.th, styles.cellMarketer]}>Marketer</Text>
                    <Text style={[styles.th, styles.cellCode]}>Code</Text>
                    <Text style={[styles.th, styles.cellOwner]}>Owner</Text>
                    <Text style={[styles.th, styles.cellEarn]}>Earned</Text>
                    <Text style={[styles.th, styles.cellFee]}>Platform Fee</Text>
                    <Text style={[styles.th, styles.cellAffiliateTake]}>Affiliate Take Home</Text>
                  </View>
                  {affiliateRows.map((row, i) => (
                    <Pressable key={i} style={[styles.row, i % 2 === 1 && styles.rowAlt]} onLongPress={() => handleUnassign(row)}>
                      <View style={styles.cellMarketer}>
                        <Text style={styles.name}>{row.affiliate_name}</Text>
                        <Text style={styles.email}>{row.affiliate_email || ''}</Text>
                      </View>
                      <View style={styles.cellCode}>
                        {row.affiliate_code ? (
                          <TouchableOpacity onPress={() => handleCopyCode(row.affiliate_code!)} style={styles.codeCopyBtn} activeOpacity={0.7}>
                            <Text style={styles.codeText}>{row.affiliate_code}</Text>
                            <Ionicons name="copy-outline" size={14} color={Theme.colors.neonBlue} />
                          </TouchableOpacity>
                        ) : row.affiliate_id && (API_URL && API_URL !== 'https://your-api.com') ? (
                          <TouchableOpacity
                            onPress={() => handleGenerateCode(row.affiliate_id!)}
                            disabled={generatingCodeFor === row.affiliate_id}
                            style={styles.generateBtn}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.generateBtnText}>{generatingCodeFor === row.affiliate_id ? '...' : 'Generate'}</Text>
                          </TouchableOpacity>
                        ) : (
                          <Text style={styles.codePlaceholder}>—</Text>
                        )}
                      </View>
                      <View style={styles.cellOwner}>
                        <Text style={styles.name}>{row.owner_name || '—'}</Text>
                        <Text style={styles.email}>{row.owner_email}</Text>
                      </View>
                      <Text style={[styles.cellEarn, styles.money]}>{formatMoney(row.lifetime_owner_earnings)}</Text>
                      <Text style={[styles.cellFee, styles.money]}>{formatMoney(row.lifetime_platform_fee ?? (row.lifetime_owner_earnings ?? 0) * 0.25)}</Text>
                      <Text style={[styles.cellAffiliateTake, styles.money]}>{formatMoney((row.lifetime_platform_fee ?? (row.lifetime_owner_earnings ?? 0) * 0.25) * 0.25)}</Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
              )}
            </View>
          </View>
        </ScrollView>

        <AffiliateAddBottomSheet
          visible={showAddModal}
          onClose={() => { setShowAddModal(false); setAssignError(null); setAssignSuccess(null); }}
          affiliateName={affiliateName}
          affiliateEmail={affiliateEmail}
          ownerEmail={ownerEmail}
          assignError={assignError}
          assignSuccess={assignSuccess}
          assignLoading={assignLoading}
          onAssignErrorClear={() => setAssignError(null)}
          onAffiliateNameChange={setAffiliateName}
          onAffiliateEmailChange={setAffiliateEmail}
          onOwnerEmailChange={setOwnerEmail}
          onAssign={handleAssign}
        />
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1 },
  loading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
  },
  headerSpacer: { width: 36 },
  plusButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBanner: {
    ...Theme.inlineBanner,
    justifyContent: 'center',
    marginBottom: Theme.spacing.sm,
  },
  hintText: {
    color: Theme.colors.lightGold,
    fontSize: 13,
    fontWeight: '500',
  },
  errorBanner: {
    ...Theme.inlineBanner,
    justifyContent: 'center',
    marginBottom: Theme.spacing.sm,
  },
  errorText: {
    color: '#FF6B6B',
    fontSize: 13,
    fontWeight: '500',
  },
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: Theme.spacing.xxl },
  section: {
    marginTop: Theme.spacing.lg,
    paddingHorizontal: Theme.spacing.lg,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: Theme.spacing.sm,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  card: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    padding: Theme.spacing.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Theme.spacing.xl,
    paddingHorizontal: Theme.spacing.lg,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginTop: Theme.spacing.sm,
  },
  emptyText: {
    fontSize: 14,
    color: Theme.colors.textTertiary,
    marginTop: Theme.spacing.xs,
    textAlign: 'center',
  },
  table: {},
  tableHeader: {
    flexDirection: 'row',
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 8,
    borderBottomWidth: 2,
    borderBottomColor: Theme.colors.glassBorder,
  },
  th: {
    fontSize: 13,
    fontWeight: '700',
    color: Theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  row: {
    flexDirection: 'row',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  rowAlt: {
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  cellOwner: {
    width: 180,
    minWidth: 180,
  },
  cellMarketer: {
    width: 180,
    minWidth: 180,
  },
  cellCode: {
    width: 120,
    minWidth: 120,
    justifyContent: 'center',
  },
  codeText: {
    fontSize: 13,
    fontWeight: '600',
    color: Theme.colors.neonBlue,
  },
  codeCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  generateBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: 'rgba(59, 130, 246, 0.2)',
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  generateBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: Theme.colors.neonBlue,
  },
  codePlaceholder: {
    fontSize: 13,
    color: Theme.colors.textTertiary,
  },
  cellEarn: {
    width: 110,
    minWidth: 110,
    textAlign: 'right',
  },
  cellFee: {
    width: 120,
    minWidth: 120,
    textAlign: 'right',
  },
  cellAffiliateTake: {
    width: 140,
    minWidth: 140,
    textAlign: 'right',
  },
  name: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  email: {
    fontSize: 13,
    color: Theme.colors.textTertiary,
    marginTop: 2,
  },
  money: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.neonBlue,
  },
});
