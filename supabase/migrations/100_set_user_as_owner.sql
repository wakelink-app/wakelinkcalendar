-- Set user 6c45e00b-ea51-48cc-b37c-7e565fc888a0 as owner + trial + active (stops subscription banner)
-- owner_subscription_active = true so any check on that flag passes; no Stripe subscription needed for trial

UPDATE user_profiles
SET role = 'owner',
    owner_trial_started_at = COALESCE(owner_trial_started_at, NOW()),
    owner_subscription_active = true,
    updated_at = NOW()
WHERE id = '6c45e00b-ea51-48cc-b37c-7e565fc888a0';
