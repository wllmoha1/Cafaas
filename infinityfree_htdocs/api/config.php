<?php
// ============================================================================
// CAFAAS API Configuration — InfinityFree (cafaas.page.gd / if0_43548325)
// Buuxi xogta MySQL Database-kaaga oo aad ka helayso:
//   InfinityFree Dashboard -> MySQL Databases
// ============================================================================

return [
    // MySQL Database (InfinityFree)
    'db_host' => getenv('CAFAAS_DB_HOST') ?: 'sqlXXX.infinityfree.com',
    'db_name' => getenv('CAFAAS_DB_NAME') ?: 'if0_43548325_cafaas',
    'db_user' => getenv('CAFAAS_DB_USER') ?: 'if0_43548325',
    'db_pass' => getenv('CAFAAS_DB_PASS') ?: 'CHANGE_ME_YOUR_DB_PASSWORD',
    'db_port' => (int)(getenv('CAFAAS_DB_PORT') ?: 3306),

    // Security (BEDDEL furayaashan marka aad online geliso!)
    'jwt_secret' => getenv('CAFAAS_JWT_SECRET') ?: 'CHANGE_THIS_TO_A_LONG_RANDOM_SECRET_KEY_2026',
    'webhook_secret' => getenv('CAFAAS_WEBHOOK_SECRET') ?: 'CHANGE_THIS_WEBHOOK_SECRET_2026',
    'is_production' => false, // Ku beddel true marka aad live u qaaddo

    // WaafiPay Live Mobile Money API (ikhtiyaari — marka aad hesho furayaasha)
    'waafipay_url' => 'https://api.waafipay.net/asm',
    'waafipay_merchant_uid' => '',
    'waafipay_api_user_id' => '',
    'waafipay_api_key' => '',

    // Live HTTP SMS Gateway (ikhtiyaari — marka aad hesho SMS provider)
    'sms_gateway_url' => '',
    'sms_api_key' => '',
    'sms_sender_id' => 'CAFAAS',
];
