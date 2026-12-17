-- Grain: one row per lab specimen (every specimen, matched or not).
-- Care-unit attribution from the hospital ADT table (transfers): the physical location
-- of the patient when the specimen was collected. Rule: same subject, a non-discharge
-- transfer row with both intime and outtime, and intime <= collection < outtime
-- (half-open, so a collection at the exact moment of a move belongs to the unit the
-- patient moved INTO). Discharge rows (no careunit, no outtime) and open rows are not
-- intervals and never match.
--   0 matches -> no_matching_transfer   (care unit UNATTRIBUTED)
--   1 match   -> attributed
--   >1        -> ambiguous_care_unit_match (no unit assigned; care unit AMBIGUOUS)
-- This is NOT the ED attribution: that one uses the ED module's stay window
-- [intime, outtime] (closed) and answers "which ED visit", while this answers "which
-- hospital location". The two can legitimately disagree at boundaries.
with specimens as (
    select specimen_id, subject_id, collection_ts from {{ ref('int_lab_specimens') }}
),

transfers as (
    select transfer_id, subject_id, careunit, intime_ts, outtime_ts
    from {{ ref('stg_mimic_hosp__transfers') }}
    where not is_discharge_event
      and outtime_ts is not null
),

matches as (
    select
        specimens.specimen_id,
        count(transfers.transfer_id)                       as n_matching_transfers,
        min(transfers.transfer_id)                         as first_transfer_id,
        min(transfers.careunit)                            as first_careunit
    from specimens
    left join transfers
        on specimens.subject_id = transfers.subject_id
        and specimens.collection_ts >= transfers.intime_ts
        and specimens.collection_ts < transfers.outtime_ts
    group by specimens.specimen_id
)

select
    specimen_id,
    n_matching_transfers,
    case when n_matching_transfers = 1 then first_transfer_id end as transfer_id,
    case when n_matching_transfers = 1 then first_careunit end    as care_unit_name,
    case
        when n_matching_transfers = 0 then 'no_matching_transfer'
        when n_matching_transfers = 1 then 'attributed'
        else 'ambiguous_care_unit_match'
    end                                                    as care_unit_attribution_status
from matches
