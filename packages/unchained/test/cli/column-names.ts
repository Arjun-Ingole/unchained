/*
 * Column names as they are found in real databases, sorted by hand into what they hold. They come
 * from the tables that common frameworks and products create (Rails and Devise, Django, Laravel,
 * ASP.NET Identity, Auth.js, Supabase, Keycloak, WordPress, MediaWiki, phpBB, Magento, GitLab) and
 * from names people commonly choose themselves. The ordinary ones include many that contain a word
 * from the others, such as "shipping". All in snake case; the test writes them in other ways too.
 */
const list = (text: string) => text.trim().split(/\s+/);

export const SECRETS = list(`
  password passwd pwd pass pw user_password user_pass hashed_password password_hash encrypted_password
  crypted_password password_digest password_salt password_hint old_password new_password user_newpassword
  temp_password db_password smtp_password smtp_pass ftp_password wifi_password admin_password passcode
  passphrase passkey pw_hash pass_hash salt user_form_salt hash digest token_digest remember_digest
  activation_digest reset_digest token access_token refresh_token id_token auth_token api_token
  bearer bearer_token csrf_token xsrf_token session_token session_tokens remember_token
  persistence_token single_access_token perishable_token authentication_token confirmation_token
  reset_password_token unlock_token invitation_token recovery_token reauthentication_token
  email_change_token_new email_change_token_current phone_change_token feed_token
  incoming_email_token static_object_token runners_token rp_token push_token device_token
  verification_token oauth_token oauth_token_secret personal_access_token user_token user_email_token
  webhook_token bot_token slack_token github_token deploy_token service_account_token jwt
  secret client_secret app_secret consumer_secret shared_secret webhook_secret signing_secret
  totp_secret otp_secret encrypted_otp_secret two_factor_secret mfa_secret secret_data secret_key
  secret_key_base secret_access_key api_secret stripe_secret jwt_secret
  api_key apikey_hash key_hash private_key private_key_pem ssh_key ssh_private_key signing_key master_key
  service_key service_role_key stripe_key encryption_key auth_key access_key session_key license_key
  deploy_key host_key openai_key sendgrid_key maps_key activation_key user_activation_key user_actkey
  otp_key recovery_key webhook_key admin_key root_key account_key storage_account_key
  otp otp_code otp_seed otp_backup_codes email_otp sms_otp totp totp_seed mfa_code two_factor_code
  two_factor_backup two_factor_recovery_codes recovery_codes recovery_code backup_codes backup_code
  verification_code confirmation_code activation_code reset_code login_code auth_code access_code
  security_code invite_code authorization_code code_verifier
  pin pin_code pin_hash card_pin user_pin cvv cvv2 cvc cvc2 card_cvc card_cvv csc
  session_id session_data session_payload sess_id sessid cookie cookies auth_cookie
  credential credentials credentials_json credential_data smtp_credentials oauth_credentials
  aws_credentials authorization authorization_header basic_auth oauth_data
  refresh recovery seed_phrase recovery_phrase mnemonic wallet_seed
  connection_string connection_uri connection_url database_url redis_url mongo_uri dsn
  magic_link login_link reset_link reset_url invite_link invite_url webhook_url signed_url presigned_url
  security_question security_answer secret_question secret_answer security_stamp
  webauthn_key webauthn_credential nonce ciphertext encrypted_data encrypted_value encrypted_ssn
  encrypted_password_iv auth_tag
  passwort kennwort contrasena senha mot_de_passe wachtwoord adgangskode losenord
  user_passwd_md5 master_password twitter_access_token gcm_registration_token paypal_secret
  encryption_iv tls_private_key pgp_private_key kms_key hmac_key session_secret cookie_secret
  client_credentials auth_hash api_user_key kdf_salt unlock_code login_pin wallet_private_key
  tfa_secret tfa_code google2fa_secret sso_token ticket_granting_ticket refresh_hash
  password_reset_code device_secret hashed_token card_security_code azure_connection_string
  imap_password vpn_psk bot_secret stripe_webhook_secret download_token card_pin_block track2_data
  saml_private_key recovery_email_token svc_passwd pwd_hash user_secret auth_data sms_code cred`);

export const PERSONAL = list(`
  date_of_birth birth_date birthdate birthday dob user_dob patient_dob birth_year place_of_birth
  birth_place born_on ssn user_ssn ssn_last4 ssn_last_four social_security_number
  social_security_no national_id national_id_number national_insurance_number nino sin_number
  tax_id tax_number personal_id citizen_id identity_number identity_card_number passport
  passport_no passport_number visa_number drivers_license drivers_license_number driving_licence
  driver_licence_no aadhaar aadhaar_number cpf curp
  iban iban_number bic swift_bic bank bank_name bank_account bank_account_number bank_account_no
  bank_details account_number account_no acct_number sort_code routing_number routing_no
  card_number card_no credit_card credit_card_number cc_number cc_last4 card_last4 card_last_four
  debit_card last4 pan
  salary annual_salary base_salary salary_amount wage hourly_wage wages income annual_income
  monthly_income household_income base_pay net_pay gross_pay pay_rate hourly_rate pay_grade
  compensation payroll_number bonus_amount credit_score
  diagnosis primary_diagnosis diagnosis_code diagnoses medical_notes medical_history medical_record_number
  medical_conditions health_status health_notes health_insurance_number insurance_number
  insurance_policy_number nhs_number medicare_number medication medications current_medications
  prescription prescription_notes allergy allergies known_allergies food_allergies symptoms illness
  blood_type blood_group blood_pressure disability disability_status disabilities pregnancy_status
  hiv_status mental_health mental_health_notes therapy_notes vaccination_status genetic_data
  clinical_notes patient_notes
  gender gender_identity sex sexual_orientation sexuality pronouns race ethnicity ethnic_group
  nationality citizenship religion religious_belief political_party political_opinion union_member
  trade_union_membership criminal_record criminal_history conviction marital_status immigration_status
  veteran_status
  ip ip_address last_ip last_login_ip current_sign_in_ip last_sign_in_ip client_ip user_ip
  signup_ip remote_ip remote_addr ip_addr
  biometric_data fingerprint face_id_template signature signature_image home_address home_phone
  emergency_contact emergency_contact_name next_of_kin maiden_name mothers_maiden_name
  patient_ssn dateofbirth date_birth health_card_number payslip_total yearly_salary net_salary
  bank_iban beneficiary_account_number tin ein steuer_id sozialversicherungsnummer
  fecha_nacimiento date_naissance blood_sugar bmi weight_kg allergies_list chronic_conditions
  sexual_preference caste spouse_name children_count criminal_convictions passport_expiry_date
  card_expiry cardholder_name billing_card_last4 ipv4 ip_v6 mother_maiden_name geo_ip garnishments
  therapist_name disability_type`);

export const ORDINARY = list(`
  id uuid guid name full_name first_name last_name display_name username user_login nickname email
  email_address phone phone_number mobile company company_name organization organization_id
  status state stage phase type kind category category_id title subtitle subject headline label
  description summary body content message note notes comment comments remark excerpt caption
  created_at updated_at deleted_at archived_at published_at created_by updated_by assigned_to owner_id
  user_id account_id customer_id order_id product_id parent_id author author_id editor team_id
  tenant_id workspace_id project_id invoice_id ticket_id booking_id shipment_id payment_id
  amount total subtotal tax tax_amount tax_rate vat_rate discount discount_amount price unit_price
  cost margin currency balance credit_balance quantity stock stock_level weight height width length
  depth size color colour material brand model sku barcode ean upc isbn serial_number batch_number
  order_number invoice_number ticket_number reference reference_number tracking_number
  purchase_order po_number contract_number
  address address_line1 address_line2 street city region county province state_code country
  country_code postal_code postcode zip zip_code latitude longitude location timezone locale language
  shipping_address ship_address billing_address shipping_method shipping_cost shipped_at delivered_at
  due_date start_date end_date starts_at ends_at expires_at completed_at cancelled_at paid_at
  renewal_date trial_ends_at opened_at closed_at scheduled_for duration duration_minutes
  url website image image_url avatar avatar_url logo logo_url thumbnail photo_url video_url file_name
  file_size file_path mime_type slug path permalink homepage link
  active is_active enabled is_default is_public visible archived verified featured position sort_order
  rank priority severity score rating votes views view_count likes like_count comment_count
  sign_in_count login_count failed_attempts last_login_at last_sign_in_at last_seen_at
  plan plan_id plan_name subscription subscription_status subscription_id billing_cycle billing_email
  seats usage_limit credits coupon coupon_code promo_code discount_code voucher gift_message
  department job_title position_title role role_name permissions manager_id hire_date
  secretary secretary_id secretariat secretariat_id monkey turkey_count hockey_team donkey jockey_name
  keyword keywords keyboard keyboard_layout keynote key_results key_account_manager public_key
  sort_key hashtag hashtags hash_tag_count tokenizer compass compass_heading passenger passenger_count
  passengers passage passive bypass_reason encompass trespass overpass underpass
  spin spinner pinned pinned_at pinterest pink opinion shipping shopping mapping pineapple
  spinal topping saltwater salted_caramel basalt asphalt exalted
  sessions_count session_count session_date session_title session_length session_notes
  cookbook digestible rehash_count postal_region laptop laptop_model stopped_at top_products
  business_name business_number business_type classname class_name assessment assessment_name
  assigned_url assigned_link progress_note harness_name process_name access_level accessible
  accessories success_note necessary mission_name
  tip trip trip_id zip_plus4 ship_to recipe recipe_id equipment shipment script transcript
  description_html subscript manuscript cryptocurrency encryption_enabled
  race_track embargo brace_size trace_id traceback terrace
  sextant essex middlesex unisex_size sexton
  income_account bankrupt_at embankment riverbank_name
  panel pane panorama company_panel expansion japan
  bicycle cubic cubic_meters aerobic public
  genre generation agenda agent_name engine gene_name general
  dobble adobe_id caliban liban cannibal library_id
  healthcheck_url wealth health_score
  signed_at signed_by signup_source design designation assignment resigned_at
  reset_at reset_count preset preset_name inset
  author_note authority authority_name authored_at unauthorized_count
  invite_count invited_by invitee_name login_url callback_url redirect_url webhook_id webhook_event
  code error_code country_name status_code language_code area_code currency_code
  source medium campaign utm_source utm_medium utm_campaign referrer channel device device_type
  browser os version app_version build_number environment hostname port region_name
  settings preferences metadata attributes options config data payload properties tags extra
  paid_amount payment_method payment_status pay_period payout_date payload_size paycheck_count
  question answer survey_answer poll_question feedback response resolution root_cause
  floor room room_number building capacity seats_total table_number vehicle plate_number mileage
  driver driver_id driver_name license_plate licence_type license_type
  bonus_points points reward_points loyalty_tier
  temperature humidity pressure voltage sensor_id reading reading_value unit units
  course course_id grade grade_level semester credits_earned enrollment_date attendance
  sin_wave single_price since original_price insight
  swift_version ipsum clip_url recipient recipient_name chip_type relationship membership_type
  hash_rate
  warehouse_code asset_tag vendor_name carrier eta fiscal_year ledger_id approved_by reviewer_id
  milestone sprint story_points severity_level repo_url commit_sha branch_name pull_request_id
  pipeline_id deployment_status runtime memory_mb cpu_cores replicas menu_item calories
  allergen_info table_count guest_count check_in check_out nightly_rate room_type floor_area
  listing_price agent_id lease_start tenant_name student_count teacher_id lesson_title chapter
  isbn13 publisher edition shelf copies_available donor_name campaign_goal species breed
  harvest_date field_size crop yield_kg machine_id shift_start operator_id defect_count
  inspection_date firmware_version signal_strength episode_number season_id runtime_minutes
  artist_name album track_number lyrics`);
