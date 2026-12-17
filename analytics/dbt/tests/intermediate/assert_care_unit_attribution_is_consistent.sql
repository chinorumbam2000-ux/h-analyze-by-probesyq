-- Error: at most one care unit per specimen, and the status agrees with the match count
-- and with the assigned unit (attributed <-> exactly one transfer; otherwise none).
select specimen_id, n_matching_transfers, transfer_id, care_unit_attribution_status
from {{ ref('int_lab_specimens__care_unit') }}
where (care_unit_attribution_status = 'attributed') <> (n_matching_transfers = 1)
   or (care_unit_attribution_status = 'attributed') <> (transfer_id is not null)
   or (care_unit_attribution_status = 'no_matching_transfer') <> (n_matching_transfers = 0)
